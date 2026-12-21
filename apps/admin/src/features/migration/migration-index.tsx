import { useState } from 'react'
import {
  ArrowRightLeft,
  History,
  Info,
  Link2,
  Lock,
  ShieldAlert,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { riseStyle } from '@/components/ui/dashboard'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuthStore } from '@/stores/auth-store'
import { FileSection } from './components/file-section'
import { HistorySection, ResultSection } from './components/history-section'
import { LiveSection } from './components/live-section'
import { useMigrationStatus } from './hooks'
import type { MigrationJob } from './types'

function PageHeader() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-xl font-bold">Migration</h1>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-[4px]"
            aria-label="About Migration"
          >
            <Info className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 rounded-[6px] text-sm">
          <p>
            Move this whole store to another EcoMate, or bring another store
            here — live over a secured link, or with an encrypted file.
          </p>
          <p className="mt-2">
            Only the Super Admin can run a migration. Replace is the default;
            a snapshot is taken first so you can roll back.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** Locked state (spec §2.2): visible, explained, with the unlock path. */
export function MigrationLockedCard() {
  return (
    <Card className="rounded-[4px]">
      <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
        <span className="kpi-icon-badge" aria-hidden>
          <Lock className="h-5 w-5" />
        </span>
        <p className="text-lg font-medium">Migration is locked</p>
        <p className="max-w-md text-sm text-muted-foreground">
          Migration is not included in any plan by default. It is unlocked
          per store, so a whole store is never moved by accident.
        </p>
        <p className="max-w-md text-sm text-muted-foreground">
          To request an unlock, contact EcoMate support and ask for Migration
          to be enabled for this store.
        </p>
        <a
          href="/license-denied?feature=migration"
          className="mt-1 text-sm font-medium text-primary hover:underline"
        >
          Upgrade
        </a>
      </CardContent>
    </Card>
  )
}

export function MigrationRestrictedCard() {
  return (
    <Card className="rounded-[4px]">
      <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
        <span className="kpi-icon-badge" aria-hidden>
          <ShieldAlert className="h-5 w-5" />
        </span>
        <p className="text-lg font-medium">Super Admin only</p>
        <p className="max-w-md text-sm text-muted-foreground">
          Only the Super Admin of this store can view or run a migration. Ask
          the Super Admin to open this page.
        </p>
      </CardContent>
    </Card>
  )
}

function MigrationStats({
  jobs,
  activeOffers,
}: {
  jobs: MigrationJob[]
  activeOffers: number
}) {
  const last = jobs.find((j) => j.status === 'completed')
  const stats = [
    {
      icon: ArrowRightLeft,
      label: 'Migration jobs',
      value: String(jobs.length),
      accent: 'kpi-accent-info',
    },
    {
      icon: History,
      label: 'Last migration',
      value: last ? new Date(last.createdAt).toLocaleDateString() : 'Never',
      accent: 'kpi-accent-success',
    },
    {
      icon: Link2,
      label: 'Active links',
      value: String(activeOffers),
      accent: 'kpi-accent-violet',
    },
  ]
  return (
    <div
      className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3"
      style={riseStyle(0)}
    >
      {stats.map((s) => (
        <Card key={s.label} className={`kpi-card rounded-[4px] ${s.accent}`}>
          <CardHeader className="flex flex-row items-center justify-between pb-1">
            <CardTitle className="text-sm font-medium">{s.label}</CardTitle>
            <span className="kpi-icon-badge shrink-0" aria-hidden>
              <s.icon className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent>
            <div className="kpi-value" data-no-translate>
              {s.value}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24 w-full rounded-[4px]" />
        ))}
      </div>
      <Skeleton className="h-9 w-full max-w-md rounded-[4px]" />
      <Skeleton className="h-64 w-full rounded-[4px]" />
    </div>
  )
}

export function MigrationPage() {
  const role = useAuthStore((s) => s.auth.user?.role)
  const isSuperAdmin = role === 'superadmin'
  const status = useMigrationStatus(isSuperAdmin)
  const [tab, setTab] = useState('live')
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)

  if (!isSuperAdmin) {
    return (
      <div className="space-y-4 p-4 sm:p-6">
        <PageHeader />
        <MigrationRestrictedCard />
      </div>
    )
  }

  const jobs = status.data?.jobs ?? []
  const offers = status.data?.offers ?? []
  const resultJob =
    jobs.find((j) => j.id === selectedJobId) ??
    jobs.find((j) => j.status === 'completed' && j.kind !== 'export_file') ??
    null

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader />

      {status.isLoading ? (
        <LoadingSkeleton />
      ) : status.isError ? (
        <Card className="rounded-[4px]">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              Could not load migration status
            </p>
            <Button variant="outline" onClick={() => status.refetch()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : status.data && !status.data.licensed ? (
        <MigrationLockedCard />
      ) : (
        <>
          <MigrationStats
            jobs={jobs}
            activeOffers={offers.filter((o) => o.status === 'active').length}
          />
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto w-full flex-wrap justify-start rounded-[4px] sm:w-fit">
              <TabsTrigger value="live" className="rounded-[4px]">
                Live migration
              </TabsTrigger>
              <TabsTrigger value="file" className="rounded-[4px]">
                File migration
              </TabsTrigger>
              <TabsTrigger value="history" className="rounded-[4px]">
                History
              </TabsTrigger>
              <TabsTrigger value="result" className="rounded-[4px]">
                Result
              </TabsTrigger>
            </TabsList>
            <TabsContent value="live" className="pt-2">
              <LiveSection offers={offers} storeName={status.data?.storeName} counts={status.data?.counts} />
            </TabsContent>
            <TabsContent value="file" className="pt-2">
              <FileSection storeName={status.data?.storeName} counts={status.data?.counts} />
            </TabsContent>
            <TabsContent value="history" className="pt-2">
              <HistorySection
                jobs={jobs}
                storeName={status.data?.storeName}
                onViewResult={(job) => {
                  setSelectedJobId(job.id)
                  setTab('result')
                }}
              />
            </TabsContent>
            <TabsContent value="result" className="pt-2">
              <ResultSection job={resultJob} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  )
}
