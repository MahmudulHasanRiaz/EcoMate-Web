import { Fragment, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { RefreshCw } from 'lucide-react'

import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { SalesChannelsGate, useSalesChannelsAccess } from './access'
import {
  apiErrorMessage, fmtDateTime, salesChannelsApi,
  type SyncRunResponse,
} from './api'

/**
 * Sync Center: run logs, open issues, failed attempts (MT sync-center
 * contract, ST look). Polls while a run is RUNNING; retry/ignore/
 * resolve are manage-only. Empty states state the fact, never a
 * fabricated health claim.
 */
type Tab = 'runs' | 'issues' | 'attempts'

export function SyncCenterPage() {
  return (
    <SalesChannelsGate title="Sync Center">
      <SyncCenter />
    </SalesChannelsGate>
  )
}

function statusVariant(status: string): 'success' | 'warning' | 'danger' | 'outline' {
  if (status === 'SUCCESS') return 'success'
  if (status === 'FAILED' || status === 'DEAD') return 'danger'
  if (status === 'PARTIAL' || status === 'RUNNING' || status === 'PENDING') return 'warning'
  return 'outline'
}

function SyncCenter() {
  const queryClient = useQueryClient()
  const { canManage } = useSalesChannelsAccess()
  const [tab, setTab] = useState<Tab>('runs')
  const [expandedRun, setExpandedRun] = useState<string | null>(null)

  const runs = useQuery({
    queryKey: ['sales-channel-sync-runs'],
    queryFn: () => salesChannelsApi.runs(),
    enabled: tab === 'runs',
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === 'RUNNING') ? 5000 : false,
  })
  const issues = useQuery({
    queryKey: ['sales-channel-sync-issues'],
    queryFn: () => salesChannelsApi.issues({ status: 'OPEN' }),
    enabled: tab === 'issues',
  })
  const attempts = useQuery({
    queryKey: ['sales-channel-sync-attempts'],
    queryFn: () => salesChannelsApi.attempts({ status: 'FAILED' }),
    enabled: tab === 'attempts',
  })
  const runItems = useQuery({
    queryKey: ['sales-channel-sync-run-items', expandedRun],
    queryFn: () => salesChannelsApi.runItems(expandedRun!),
    enabled: !!expandedRun,
  })

  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      toast.success('Done')
      queryClient.invalidateQueries({ queryKey: ['sales-channel-sync-issues'] })
      queryClient.invalidateQueries({ queryKey: ['sales-channel-sync-attempts'] })
      queryClient.invalidateQueries({ queryKey: ['sales-channel-stores'] })
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Action failed')),
  })

  const active = tab === 'runs' ? runs : tab === 'issues' ? issues : attempts

  return (
    <>
      <Header fixed>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">Sync Center</h1>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ThemeSwitch />
          <ProfileDropdown />
        </div>
      </Header>
      <Main>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {([
              ['runs', 'Sync runs'], ['issues', 'Open issues'], ['attempts', 'Failed attempts'],
            ] as Array<[Tab, string]>).map(([value, label]) => (
              <Button key={value} size="sm" variant={tab === value ? 'default' : 'outline'}
                onClick={() => setTab(value)}>
                {label}
                {value === 'issues' && !!issues.data?.length && ` (${issues.data.length})`}
              </Button>
            ))}
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" onClick={() => active.refetch()}>
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/op/sales-channels">Sales Channels</Link>
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              {active.isLoading ? (
                <div className="p-5"><EcoMateLoader /></div>
              ) : active.isError ? (
                <div className="space-y-2 p-5">
                  <p className="text-sm text-muted-foreground">Could not load sync data.</p>
                  <Button size="sm" variant="outline" onClick={() => active.refetch()}>Retry</Button>
                </div>
              ) : tab === 'runs' ? (
                !runs.data?.length ? (
                  <p className="p-5 text-center text-sm text-muted-foreground">
                    No sync runs yet. Connect a store, then run a sync.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Store</TableHead><TableHead>Scope</TableHead>
                        <TableHead>Status</TableHead><TableHead>Result</TableHead>
                        <TableHead>Started</TableHead><TableHead />
                      </TableRow></TableHeader>
                      <TableBody>
                        {runs.data.map((run: SyncRunResponse) => (
                          <Fragment key={run.id}>
                            <TableRow>
                              <TableCell>{run.storeName ?? 'All stores'}</TableCell>
                              <TableCell>{run.scope}</TableCell>
                              <TableCell>
                                <Badge variant={statusVariant(run.status)}>{run.status}</Badge>
                              </TableCell>
                              <TableCell className="text-sm text-muted-foreground">
                                {run.createdCount} created · {run.updatedCount} updated · {run.skippedCount} skipped · {run.failedCount} failed
                              </TableCell>
                              <TableCell className="text-sm">{fmtDateTime(run.startedAt)}</TableCell>
                              <TableCell>
                                <Button size="sm" variant="ghost"
                                  onClick={() => setExpandedRun(expandedRun === run.id ? null : run.id)}>
                                  {expandedRun === run.id ? 'Hide log' : 'View log'}
                                </Button>
                              </TableCell>
                            </TableRow>
                            {expandedRun === run.id && (
                              <TableRow key={`${run.id}-items`}>
                                <TableCell colSpan={6} className="bg-muted/40">
                                  {runItems.isLoading ? 'Loading log…'
                                    : runItems.isError ? 'Could not load run log.'
                                    : !runItems.data?.length ? 'No item log for this run.'
                                    : (
                                      <ul className="space-y-1 text-sm">
                                        {runItems.data.map((item) => (
                                          <li key={item.id} className="flex flex-wrap gap-2">
                                            <Badge variant={statusVariant(item.status)}>{item.status}</Badge>
                                            <span>{item.objectType} {item.externalObjectId ?? ''}</span>
                                            {item.reason && (
                                              <span className="text-muted-foreground">{item.reason}</span>
                                            )}
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )
              ) : tab === 'issues' ? (
                !issues.data?.length ? (
                  <p className="p-5 text-center text-sm text-muted-foreground">No open sync issues.</p>
                ) : issues.data.map((issue) => (
                  <div key={issue.id} className="flex flex-wrap items-center gap-3 border-b p-4 last:border-0">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">{issue.message}</p>
                      <p className="text-xs text-muted-foreground">
                        {issue.storeName ?? issue.storeId} · {issue.objectType} {issue.objectKey}
                        {' · '}{issue.occurrences} times · last {fmtDateTime(issue.lastSeenAt)}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" disabled={act.isPending}
                          onClick={() => act.mutate(() => salesChannelsApi.resolveIssue(issue.id))}>
                          Resolve
                        </Button>
                        <Button size="sm" variant="ghost" disabled={act.isPending}
                          onClick={() => act.mutate(() => salesChannelsApi.ignoreIssue(issue.id))}>
                          Ignore
                        </Button>
                      </div>
                    )}
                  </div>
                ))
              ) : !attempts.data?.length ? (
                <p className="p-5 text-center text-sm text-muted-foreground">No failed sync attempts.</p>
              ) : attempts.data.map((attempt) => (
                <div key={attempt.id} className="flex flex-wrap items-center gap-3 border-b p-4 last:border-0">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">
                      {attempt.objectType} {attempt.objectKey}
                    </p>
                    <p className="break-words text-xs text-muted-foreground">
                      {attempt.storeName ?? attempt.storeId ?? ''} · attempt {attempt.attemptNo}
                      {attempt.errorMessage ? ` · ${attempt.errorMessage}` : ''}
                      {attempt.nextRetryAt ? ` · next retry ${fmtDateTime(attempt.nextRetryAt)}` : ''}
                    </p>
                  </div>
                  <Badge variant={statusVariant(attempt.status)}>{attempt.status}</Badge>
                  {canManage && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" disabled={act.isPending}
                        onClick={() => act.mutate(() => salesChannelsApi.retryAttempt(attempt.id))}>
                        Retry
                      </Button>
                      <Button size="sm" variant="ghost" disabled={act.isPending}
                        onClick={() => act.mutate(() => salesChannelsApi.ignoreAttempt(attempt.id))}>
                        Ignore
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </Main>
    </>
  )
}
