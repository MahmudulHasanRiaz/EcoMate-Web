import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  CheckCircle2,
  CircleAlert,
  Download,
  Eye,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { migrationApi } from '../api'
import { redirectsToCsv } from '../chunk-upload'
import {
  useCancelJob,
  useChecklist,
  useChecklistAction,
  useCutoverJob,
  useRedirectMap,
  useResumeJob,
  useRollbackJob,
} from '../hooks'
import type { MigrationJob } from '../types'
import {
  ConfirmDialog,
  CountsChips,
  ProgressBar,
  StatusBadge,
  errorMessage,
  jobErrorText,
  warningText,
} from './shared'

const KIND_LABEL: Record<MigrationJob['kind'], string> = {
  export_file: 'Export file',
  import_file: 'Import file',
  live_export: 'Live export',
  live_import: 'Live import',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

async function downloadExport(job: MigrationJob) {
  try {
    const res = await migrationApi.download(job.id)
    const raw = res.headers?.['content-disposition']
    const disposition = Array.isArray(raw) ? raw[0] : raw
    const filename =
      disposition?.match(/filename="?([^";]+)"?/)?.[1] ??
      `migration-${job.id}.ecomate`
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  } catch (err) {
    toast.error(errorMessage(err, 'Download failed'))
  }
}

function JobRow({
  job,
  storeName,
  onViewResult,
}: {
  job: MigrationJob
  storeName?: string
  onViewResult: (job: MigrationJob) => void
}) {
  const resume = useResumeJob()
  const cancel = useCancelJob()
  const rollback = useRollbackJob()
  const cutover = useCutoverJob()
  const [rollbackOpen, setRollbackOpen] = useState(false)
  const [cutoverOpen, setCutoverOpen] = useState(false)
  const [stepUp, setStepUp] = useState('')
  const [rollbackStepUp, setRollbackStepUp] = useState('')
  const [rollbackTyped, setRollbackTyped] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const inCutoverState = (job.state ?? '').includes('CUTOVER')
  useEffect(() => {
    if (!inCutoverState) return
    const t = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(t)
  }, [inCutoverState])

  const error = jobErrorText(job)
  const table = job.progress.table ?? job.progress.entity
  const inCutover = (job.state ?? '').includes('CUTOVER')
  const canCancel =
    (job.status === 'queued' || job.status === 'running') &&
    !inCutover &&
    job.canCancel !== false
  const canRollback =
    job.canRollback ??
    (job.status === 'completed' &&
      (job.kind === 'import_file' || job.kind === 'live_import'))
  const lag = job.progress.deltaLag
  const lagSmall = lag === undefined || lag < 1000
  const canCutover =
    job.state === 'DELTA' &&
    job.status === 'running' &&
    job.verifyPassed === true &&
    lagSmall
  const waitingForCutover =
    job.state === 'DELTA' && job.status === 'running' && !canCutover
  const cutoverElapsed = job.cutoverStartedAt
    ? Math.max(0, Math.floor((now - new Date(job.cutoverStartedAt).getTime()) / 1000))
    : null

  return (
    <div className="space-y-2 rounded-[4px] border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{KIND_LABEL[job.kind]}</span>
        {job.mode && (
          <span className="text-xs text-muted-foreground">
            {job.mode === 'replace' ? 'Replace' : 'Merge'}
          </span>
        )}
        <StatusBadge status={job.status} />
        <span
          className="ml-auto text-xs text-muted-foreground"
          data-no-translate
        >
          {new Date(job.createdAt).toLocaleString()}
        </span>
      </div>

      {(job.status === 'running' ||
        job.status === 'queued' ||
        job.status === 'paused' ||
        job.status === 'failed') && (
        <div className="space-y-1">
          <ProgressBar percent={job.progress.percent} />
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span data-no-translate>{Math.round(job.progress.percent)}%</span>
            {job.progress.phase && (
              <span data-no-translate>{job.progress.phase}</span>
            )}
            {table && <span data-no-translate>{table}</span>}
            {job.progress.total > 0 && (
              <span>
                <span data-no-translate>
                  {job.progress.done}/{job.progress.total}
                </span>{' '}
                <span>rows</span>
              </span>
            )}
            {job.progress.bytesTotal !== undefined &&
              job.progress.bytesTotal > 0 && (
                <span data-no-translate>
                  {formatBytes(job.progress.bytesTransferred ?? 0)} /{' '}
                  {formatBytes(job.progress.bytesTotal)}
                </span>
              )}
            {job.progress.deltaLag !== undefined && job.progress.deltaLag > 0 && (
              <span>
                <span>Delta lag</span>{' '}
                <span data-no-translate>{job.progress.deltaLag}</span>
              </span>
            )}
          </p>
        </div>
      )}

      {error && (
        <p className="rounded-[4px] bg-danger-soft p-2 text-sm text-danger-ink">
          <span>Stopped at step</span>{' '}
          <span data-no-translate>
            {typeof job.error === 'object' && job.error?.phase
              ? job.error.phase
              : job.progress.phase}
          </span>
          <span data-no-translate>: {error}</span>
        </p>
      )}

      {job.snapshot?.exists && (
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>Rollback snapshot ready</span>
          {job.snapshot.sizeBytes !== undefined && (
            <span data-no-translate>{formatBytes(job.snapshot.sizeBytes)}</span>
          )}
          {job.snapshot.expiresAt && (
            <span>
              <span>Kept until</span>{' '}
              <span data-no-translate>
                {new Date(job.snapshot.expiresAt).toLocaleDateString()}
              </span>
            </span>
          )}
        </p>
      )}

      {inCutover && cutoverElapsed !== null && (
        <p className="text-sm font-medium">
          <span>Cutover in progress</span>{' '}
          <span data-no-translate>
            {String(Math.floor(cutoverElapsed / 60)).padStart(2, '0')}:
            {String(cutoverElapsed % 60).padStart(2, '0')}
          </span>
        </p>
      )}

      {waitingForCutover && (
        <p className="text-xs text-muted-foreground">
          {job.verifyPassed !== true
            ? 'Cutover opens after verification passes'
            : 'Cutover opens when the remaining changes are small'}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {job.kind === 'export_file' && job.status === 'completed' && (
          <Button variant="outline" size="sm" onClick={() => downloadExport(job)}>
            <Download className="mr-1 h-3.5 w-3.5" />
            Download
          </Button>
        )}
        {(job.status === 'failed' || job.status === 'paused') && (
          <Button
            variant="outline"
            size="sm"
            disabled={resume.isPending}
            onClick={() =>
              resume.mutate(job.id, {
                onSuccess: () => toast.success('Migration resumed'),
                onError: (err) =>
                  toast.error(errorMessage(err, 'Could not resume')),
              })
            }
          >
            <Play className="mr-1 h-3.5 w-3.5" />
            Resume
          </Button>
        )}
        {canCutover && (
          <Button size="sm" onClick={() => setCutoverOpen(true)}>
            Start cutover
          </Button>
        )}
        {canCancel && (
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            disabled={cancel.isPending}
            onClick={() =>
              cancel.mutate(job.id, {
                onSuccess: () => toast.success('Migration cancelled'),
                onError: (err) =>
                  toast.error(errorMessage(err, 'Could not cancel')),
              })
            }
          >
            <XCircle className="mr-1 h-3.5 w-3.5" />
            Cancel migration
          </Button>
        )}
        {canRollback && (
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            onClick={() => setRollbackOpen(true)}
          >
            <RotateCcw className="mr-1 h-3.5 w-3.5" />
            Roll back
          </Button>
        )}
        {job.status === 'completed' && job.kind !== 'export_file' && (
          <Button variant="outline" size="sm" onClick={() => onViewResult(job)}>
            <Eye className="mr-1 h-3.5 w-3.5" />
            View result
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={rollbackOpen}
        onOpenChange={setRollbackOpen}
        title="Roll back this migration?"
        description="This store goes back to the snapshot taken before the migration. Data added after the migration will be lost."
        confirmLabel="Roll back"
        isPending={
          rollback.isPending ||
          !rollbackStepUp ||
          rollbackTyped.trim() !== (storeName?.trim() || 'ROLLBACK')
        }
        onConfirm={() =>
          rollback.mutate(
            { id: job.id, stepUpPassword: rollbackStepUp },
            {
              onSuccess: () => {
                toast.success('Rollback started')
                setRollbackOpen(false)
                setRollbackStepUp('')
                setRollbackTyped('')
              },
              onError: (err) =>
                toast.error(errorMessage(err, 'Could not roll back')),
            },
          )
        }
      >
        <div className="space-y-3">
          {(job.newOrdersSinceMigration ?? 0) > 0 && (
            <p className="rounded-[4px] bg-warning-soft p-3 text-sm text-warning-ink">
              <span>New orders since the migration</span>{' '}
              <span data-no-translate>{job.newOrdersSinceMigration}</span>
              <span>
                {' '}
                — they will be lost from the live store. Take a backup first
                if you need them.
              </span>{' '}
              <a href="/mon/backup" className="font-medium underline">
                Open Backup
              </a>
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor={`rollback-step-up-${job.id}`}>Your password</Label>
            <Input
              id={`rollback-step-up-${job.id}`}
              type="password"
              autoComplete="current-password"
              value={rollbackStepUp}
              onChange={(e) => setRollbackStepUp(e.target.value)}
              className="rounded-[4px]"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`rollback-typed-${job.id}`}>
              {storeName
                ? 'Type the store name to confirm'
                : 'Type ROLLBACK to confirm'}
            </Label>
            {storeName && (
              <p className="text-sm font-medium" data-no-translate>
                {storeName}
              </p>
            )}
            <Input
              id={`rollback-typed-${job.id}`}
              value={rollbackTyped}
              onChange={(e) => setRollbackTyped(e.target.value)}
              className="rounded-[4px]"
              autoComplete="off"
            />
          </div>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={cutoverOpen}
        onOpenChange={setCutoverOpen}
        title="Start cutover?"
        description="The source store stops taking changes for a short time while the last changes move over."
        confirmLabel="Start cutover"
        isPending={cutover.isPending}
        onConfirm={() => {
          if (!stepUp) {
            toast.error('Enter your password to continue')
            return
          }
          cutover.mutate(
            { id: job.id, stepUpPassword: stepUp },
            {
              onSuccess: () => {
                toast.success('Cutover started')
                setCutoverOpen(false)
                setStepUp('')
              },
              onError: (err) =>
                toast.error(errorMessage(err, 'Could not start cutover')),
            },
          )
        }}
      >
        <div className="space-y-1">
          <Label htmlFor={`cutover-step-up-${job.id}`}>Your password</Label>
          <Input
            id={`cutover-step-up-${job.id}`}
            type="password"
            autoComplete="current-password"
            value={stepUp}
            onChange={(e) => setStepUp(e.target.value)}
            className="rounded-[4px]"
          />
        </div>
      </ConfirmDialog>
    </div>
  )
}

export function HistorySection({
  jobs,
  storeName,
  onViewResult,
}: {
  jobs: MigrationJob[]
  storeName?: string
  onViewResult: (job: MigrationJob) => void
}) {
  if (jobs.length === 0) {
    return (
      <Card className="rounded-[4px]">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          No migrations yet
        </CardContent>
      </Card>
    )
  }
  return (
    <div className="space-y-2">
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} storeName={storeName} onViewResult={onViewResult} />
      ))}
    </div>
  )
}

export function ResultSection({ job }: { job: MigrationJob | null }) {
  const redirectMap = useRedirectMap(job?.id ?? null)
  const checklist = useChecklist(job?.id ?? null)
  const checklistAction = useChecklistAction()

  if (!job) {
    return (
      <Card className="rounded-[4px]">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          No completed migration yet
        </CardContent>
      </Card>
    )
  }

  const redirects = redirectMap.data?.redirects ?? job.result?.redirectMap ?? []
  const items = checklist.data?.items ?? job.result?.reconnectChecklist ?? []
  const counts = job.result?.counts ?? {}
  const conflicts = job.result?.conflicts ?? []
  const warnings = job.result?.warnings ?? []
  const checklistDone = items.every((item) =>
    ['verified', 'not_applicable', 'dismissed', 'done'].includes(item.status),
  )
  const checklistSettled = items.filter((item) =>
    ['verified', 'not_applicable', 'dismissed', 'done'].includes(item.status),
  ).length

  const downloadCsv = () => {
    const url = URL.createObjectURL(
      new Blob([redirectsToCsv(redirects)], { type: 'text/csv' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'redirect-map.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rounded-[4px]">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">What moved</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {Object.keys(counts).length === 0 ? (
            <p className="text-sm text-muted-foreground">No counts reported</p>
          ) : (
            <CountsChips counts={counts} />
          )}

          {warnings.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-medium">Warnings</p>
              <ul className="list-disc space-y-1 pl-5 text-sm text-warning-ink">
                {warnings.map((warning, i) => (
                  <li key={i}>{warningText(warning)}</li>
                ))}
              </ul>
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-medium">Merge conflicts</p>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {conflicts.map((conflict, i) => (
                  <li key={i} className="rounded-[4px] border p-2">
                    <span className="font-medium" data-no-translate>
                      {conflict.entity}
                    </span>{' '}
                    <span data-no-translate>{conflict.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Redirect map</p>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              disabled={redirects.length === 0}
              onClick={downloadCsv}
            >
              <Download className="mr-1 h-3.5 w-3.5" />
              Download CSV
            </Button>
          </div>
          {redirectMap.isLoading ? (
            <Skeleton className="h-16 w-full rounded-[4px]" />
          ) : redirects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No redirects</p>
          ) : (
            <div className="max-h-64 overflow-auto rounded-[4px] border">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-2 py-1.5 font-medium">From</th>
                    <th className="px-2 py-1.5 font-medium">To</th>
                  </tr>
                </thead>
                <tbody>
                  {redirects.map((r) => (
                    <tr key={`${r.from}->${r.to}`} className="border-b last:border-0">
                      <td className="break-all px-2 py-1.5" data-no-translate>
                        {r.from}
                      </td>
                      <td className="break-all px-2 py-1.5" data-no-translate>
                        {r.to}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-[4px]">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Reconnect checklist</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.length > 0 && !checklistDone && (
            <p className="rounded-[4px] bg-warning-soft p-3 text-sm text-warning-ink">
              This migration is not fully done until every item below is
              checked or dismissed.
            </p>
          )}
          {items.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span data-no-translate>
                {checklistSettled}/{items.length}
              </span>{' '}
              <span>settled</span>
            </p>
          )}
          {checklist.isLoading ? (
            <Skeleton className="h-16 w-full rounded-[4px]" />
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing to reconnect
            </p>
          ) : (
            <ul className="space-y-2">
              {items.map((item) => (
                <li
                  key={item.key}
                  className="flex items-start gap-2 rounded-[4px] border p-2.5"
                >
                  {['done', 'connected', 'verified', 'not_applicable', 'dismissed'].includes(item.status) ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" />
                  ) : (
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium" data-no-translate>
                      {item.label}
                    </p>
                    {item.detail && (
                      <p
                        className="text-xs text-muted-foreground"
                        data-no-translate
                      >
                        {item.detail}
                      </p>
                    )}
                  </div>
                  <span className="ml-auto flex shrink-0 flex-wrap items-center gap-1">
                    <StatusBadge status={item.status} />
                    {item.status === 'needs_action' && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={checklistAction.isPending}
                          onClick={() =>
                            checklistAction.mutate(
                              { jobId: job.id, key: item.key, action: 'complete' },
                              {
                                onError: (err) =>
                                  toast.error(
                                    errorMessage(err, 'Could not update the checklist'),
                                  ),
                              },
                            )
                          }
                        >
                          Mark done
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={checklistAction.isPending}
                          onClick={() =>
                            checklistAction.mutate(
                              { jobId: job.id, key: item.key, action: 'dismiss' },
                              {
                                onError: (err) =>
                                  toast.error(
                                    errorMessage(err, 'Could not update the checklist'),
                                  ),
                              },
                            )
                          }
                        >
                          Dismiss
                        </Button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
