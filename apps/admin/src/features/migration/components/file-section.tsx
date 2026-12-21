import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Download, FileUp, ShieldCheck, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { passphraseStrength, uploadPercent } from '../chunk-upload'
import {
  useApplyImport,
  useExportFile,
  useFinalizeImport,
  useUploadImport,
} from '../hooks'
import type { FinalizeResponse, MigrationMode } from '../types'
import {
  CountsChips,
  ModeRadio,
  ProgressBar,
  ReplaceConfirmDialog,
  errorMessage,
  useReplaceConfirm,
  warningText,
} from './shared'

const STRENGTH_LABELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong']

function StrengthMeter({ passphrase }: { passphrase: string }) {
  const score = passphraseStrength(passphrase)
  return (
    <div className="space-y-1">
      <div className="flex gap-1" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-[4px] ${
              i < score ? 'bg-primary' : 'bg-muted'
            }`}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {passphrase.length < 12
          ? 'Use at least 12 characters'
          : STRENGTH_LABELS[score]}
      </p>
    </div>
  )
}

function ExportCard() {
  const exportFile = useExportFile()
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [stepUp, setStepUp] = useState('')

  const handleExport = () => {
    if (passphrase.length < 12) {
      toast.error('Use at least 12 characters')
      return
    }
    if (passphrase !== confirm) {
      toast.error('Passphrases do not match')
      return
    }
    if (!stepUp) {
      toast.error('Enter your password to continue')
      return
    }
    exportFile.mutate(
      { passphrase, stepUpPassword: stepUp },
      {
        onSuccess: () => {
          toast.success('Export started')
          setPassphrase('')
          setConfirm('')
          setStepUp('')
        },
        onError: (err) =>
          toast.error(errorMessage(err, 'Could not start the export')),
      },
    )
  }

  return (
    <Card className="rounded-[4px]">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Export to file</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          The file is a snapshot of this store at this moment. Orders placed
          after the export are not in the file.
        </p>
        <div className="space-y-1">
          <Label htmlFor="export-passphrase">Migration passphrase</Label>
          <Input
            id="export-passphrase"
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className="rounded-[4px]"
          />
          <StrengthMeter passphrase={passphrase} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="export-passphrase-confirm">
            Type the passphrase again
          </Label>
          <Input
            id="export-passphrase-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="rounded-[4px]"
          />
        </div>
        <p className="text-sm text-muted-foreground">
          The passphrase is never stored and cannot be recovered. If you lose
          it, export again with a new passphrase.
        </p>
        <div className="space-y-1">
          <Label htmlFor="export-step-up">Your password</Label>
          <Input
            id="export-step-up"
            type="password"
            autoComplete="current-password"
            value={stepUp}
            onChange={(e) => setStepUp(e.target.value)}
            className="rounded-[4px]"
          />
        </div>
        <Button onClick={handleExport} disabled={exportFile.isPending}>
          <Download className="mr-1 h-4 w-4" />
          {exportFile.isPending ? 'Starting...' : 'Start export'}
        </Button>
      </CardContent>
    </Card>
  )
}

function ImportCard({
  storeName,
  counts,
}: {
  storeName?: string
  counts?: Record<string, number>
}) {
  const upload = useUploadImport()
  const finalize = useFinalizeImport()
  const apply = useApplyImport()
  const replaceConfirm = useReplaceConfirm()
  const fileInput = useRef<HTMLInputElement>(null)

  const [file, setFile] = useState<File | null>(null)
  const [mode, setMode] = useState<MigrationMode>('replace')
  const [dragOver, setDragOver] = useState(false)
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(
    null,
  )
  const [importId, setImportId] = useState<string | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [summary, setSummary] = useState<FinalizeResponse | null>(null)
  const [expectedFingerprint, setExpectedFingerprint] = useState('')
  const [fingerprintConfirmed, setFingerprintConfirmed] = useState(false)

  const pickFile = (picked: File | undefined) => {
    if (!picked) return
    if (!picked.name.toLowerCase().endsWith('.ecomate')) {
      toast.error('Choose a .ecomate file')
      return
    }
    setFile(picked)
    setProgress(null)
    setImportId(null)
    setSummary(null)
  }

  const handleUpload = () => {
    if (!file) return
    upload.mutate(
      {
        file,
        mode,
        onProgress: (sent, total) => setProgress({ sent, total }),
      },
      {
        onSuccess: (data) => {
          setImportId(data.importId)
          toast.success('Upload complete')
        },
        onError: (err) =>
          toast.error(
            errorMessage(
              err,
              'Upload stopped — start again to resume from where it stopped',
            ),
          ),
      },
    )
  }

  const handleFinalize = () => {
    if (!importId) return
    if (!passphrase) {
      toast.error('Enter the migration passphrase')
      return
    }
    finalize.mutate(
      { importId, passphrase },
      {
        onSuccess: (data) => setSummary(data),
        onError: (err) =>
          toast.error(errorMessage(err, 'Could not open this file')),
      },
    )
  }

  const fingerprintMismatch =
    summary?.fingerprint_match === false ||
    (expectedFingerprint.trim() !== '' &&
      summary?.signing_fingerprint !== undefined &&
      expectedFingerprint.trim() !== summary.signing_fingerprint)

  const handleApply = () => {
    if (!importId || fingerprintMismatch || !fingerprintConfirmed) return
    replaceConfirm.run(mode, () =>
      apply.mutate(importId, {
        onSuccess: () => {
          toast.success('Migration started')
          setFile(null)
          setImportId(null)
          setSummary(null)
          setPassphrase('')
          setProgress(null)
          setFingerprintConfirmed(false)
        },
        onError: (err) =>
          toast.error(errorMessage(err, 'Could not start the migration')),
      }),
    )
  }

  const percent = progress ? uploadPercent(progress.sent, progress.total) : 0

  return (
    <Card className="rounded-[4px]">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Import from file</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div
          role="button"
          tabIndex={0}
          aria-label="Choose a .ecomate file"
          onClick={() => fileInput.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInput.current?.click()
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            pickFile(e.dataTransfer.files?.[0])
          }}
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-[4px] border border-dashed p-4 text-center ${
            dragOver ? 'border-primary bg-primary/5' : ''
          }`}
        >
          <FileUp className="h-6 w-6 text-muted-foreground" />
          {file ? (
            <span className="break-all text-sm font-medium" data-no-translate>
              {file.name}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">
              Drop the .ecomate file here, or tap to choose
            </span>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".ecomate"
          className="hidden"
          aria-label="Choose a .ecomate file"
          onChange={(e) => pickFile(e.target.files?.[0])}
        />
        <div className="space-y-1">
          <Label>Mode</Label>
          <ModeRadio value={mode} onChange={setMode} idPrefix="import" />
        </div>

        {progress && (
          <div className="space-y-1">
            <ProgressBar percent={percent} />
            <p className="text-xs text-muted-foreground">
              <span>Uploaded</span>{' '}
              <span data-no-translate>{percent}%</span>
            </p>
          </div>
        )}

        {!importId && (
          <Button
            onClick={handleUpload}
            disabled={!file || upload.isPending}
          >
            <Upload className="mr-1 h-4 w-4" />
            {upload.isPending ? 'Uploading...' : 'Upload file'}
          </Button>
        )}

        {importId && !summary && (
          <div className="space-y-2">
            <div className="space-y-1">
              <Label htmlFor="import-passphrase">Migration passphrase</Label>
              <Input
                id="import-passphrase"
                type="password"
                autoComplete="off"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                className="rounded-[4px]"
              />
            </div>
            <Button onClick={handleFinalize} disabled={finalize.isPending}>
              <ShieldCheck className="mr-1 h-4 w-4" />
              {finalize.isPending ? 'Checking...' : 'Check file'}
            </Button>
          </div>
        )}

        {summary && (
          <div className="space-y-3 rounded-[4px] border p-3">
            <p className="text-sm font-medium">File summary</p>
            <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
              {summary.manifest?.store_name && (
                <div>
                  <dt className="text-muted-foreground">Source store</dt>
                  <dd data-no-translate>{summary.manifest.store_name}</dd>
                </div>
              )}
              {summary.manifest?.source_domain && (
                <div>
                  <dt className="text-muted-foreground">Source domain</dt>
                  <dd data-no-translate>{summary.manifest.source_domain}</dd>
                </div>
              )}
              {summary.manifest?.created_at && (
                <div>
                  <dt className="text-muted-foreground">Exported at</dt>
                  <dd data-no-translate>
                    {new Date(summary.manifest.created_at).toLocaleString()}
                  </dd>
                </div>
              )}
              {summary.signing_fingerprint && (
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">
                    Signing fingerprint
                  </dt>
                  <dd className="break-all font-mono text-xs" data-no-translate>
                    {summary.signing_fingerprint}
                  </dd>
                </div>
              )}
            </dl>

            {summary.manifest?.counts &&
              Object.keys(summary.manifest.counts).length > 0 && (
                <CountsChips counts={summary.manifest.counts} />
              )}

            {summary.warnings && summary.warnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Warnings</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-warning-ink">
                  {summary.warnings.map((warning, i) => (
                    <li key={i}>{warningText(warning)}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="expected-fingerprint">
                Fingerprint from the source store
              </Label>
              <Input
                id="expected-fingerprint"
                value={expectedFingerprint}
                onChange={(e) => setExpectedFingerprint(e.target.value)}
                className="rounded-[4px] font-mono text-xs"
              />
            </div>

            {fingerprintMismatch ? (
              <p className="rounded-[4px] bg-danger-soft p-3 text-sm text-danger-ink">
                The fingerprint does not match. Do not apply this file — check
                that it came from the right store.
              </p>
            ) : (
              <>
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="fingerprint-confirmed"
                    checked={fingerprintConfirmed}
                    onCheckedChange={(v) =>
                      setFingerprintConfirmed(v === true)
                    }
                  />
                  <Label htmlFor="fingerprint-confirmed">
                    This fingerprint matches the source store
                  </Label>
                </div>
                <Button
                  onClick={handleApply}
                  disabled={!fingerprintConfirmed || apply.isPending}
                >
                  {apply.isPending ? 'Starting...' : 'Apply migration'}
                </Button>
              </>
            )}
          </div>
        )}

        <ReplaceConfirmDialog
          open={replaceConfirm.confirmOpen}
          onOpenChange={replaceConfirm.setConfirmOpen}
          storeName={storeName}
          counts={summary?.target_counts ?? counts}
          isPending={apply.isPending}
          onConfirm={replaceConfirm.confirm}
        />
      </CardContent>
    </Card>
  )
}

export function FileSection({
  storeName,
  counts,
}: {
  storeName?: string
  counts?: Record<string, number>
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ExportCard />
      <ImportCard storeName={storeName} counts={counts} />
    </div>
  )
}
