'use client'

import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { useLicenseStore } from '@/stores/license-store'
import { useDateFilter } from '../use-date-filter'
import { DateFilter } from './DateFilter'
import { ViewSwitch } from './ViewSwitch'
import { DashboardGrid } from './DashboardGrid'
import { monWidgets } from '../config/mon-widgets'
import { opWidgets } from '../config/op-widgets'
import { LayoutGrid } from 'lucide-react'
import { PageInfo } from '@/components/page-info'
import { riseStyle } from '@/components/ui/dashboard'
import { canAccess } from '../constants'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { ProfileDropdown } from '@/components/profile-dropdown'
import type { RoleKey } from '../types'

// Import widgets for custom Operations layout
import { OperationalKpiStrip } from '../widgets/OperationalKpiStrip'
import { PendingOrders } from '../widgets/PendingOrders'
import { RecentOrders } from '../widgets/RecentOrders'
import { SystemAlerts } from '../widgets/SystemAlerts'
import { ActivityLog } from '../widgets/ActivityLog'
import { LowStockAlert } from '../widgets/LowStockAlert'

interface DashboardWrapperProps {
  route: 'mon' | 'op'
}

export function DashboardWrapper({ route }: DashboardWrapperProps) {
  const { preset, dateRange, view, setView } = useDateFilter()
  const userRole = (useAuthStore(s => s.auth.user?.role) || 'cashier') as RoleKey

  const licenseLoaded = useLicenseStore(s => s.loaded)
  const hasFeature = useLicenseStore(s => s.hasFeature)
  const configs = useMemo(() => {
    const all = route === 'mon' ? monWidgets : opWidgets
    // Fail-closed until licence loads: cached features may predate a downgrade.
    return all.filter(cfg => canAccess(userRole, cfg.minRole) && (!cfg.feature || (licenseLoaded && hasFeature(cfg.feature))))
  }, [route, userRole, licenseLoaded, hasFeature])
  const showActivity = configs.some(cfg => cfg.id === 'activity')

  return (
    <>
      <Header>
        <GlobalSearchBar className="me-auto" />
        <ThemeSwitch />
        <ProfileDropdown />
      </Header>
      
      {route === 'mon' ? (
        <Main>
          <div className="mb-4 flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="page-header">
              <span className="page-header-icon bg-info-soft text-info-ink">
                <LayoutGrid className="size-4" />
              </span>
              <div>
                <div className="flex min-w-0 items-center gap-1">
                  <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">Management Dashboard</h1>
                  <PageInfo text="Now · what needs attention — trends, profit and comparisons live in Analytics." />
                </div>
                <Link to="/mon/analytics" className="text-xs text-muted-foreground underline underline-offset-2">Analytics</Link>
              </div>
            </div>
            <DateFilter />
          </div>
          <DashboardGrid
            configs={configs}
            widgetProps={{ dateRange, preset, userRole }}
          />
        </Main>
      ) : (
        <Main className="space-y-4">
          {/* Header section (Sticky) */}
          <div>
            <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="page-header">
                <span className="page-header-icon bg-info-soft text-info-ink">
                  <LayoutGrid className="size-4" />
                </span>
                <div>
                  <div className="flex min-w-0 items-center gap-1">
                    <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">Operations Dashboard</h1>
                    <PageInfo text={view === 'pipeline' ? 'Where orders created in the selected period stand now' : 'What happened in the selected period'} />
                  </div>
                </div>
              </div>
              <div className="flex min-w-0 w-full flex-wrap items-center gap-2 xl:w-auto xl:flex-1 xl:justify-end">
                <ViewSwitch view={view} onChange={setView} />
                <DateFilter />
              </div>
            </div>
          </div>

          {/* Level 1: Executive KPI Overview */}
          <OperationalKpiStrip
            dateRange={dateRange}
            preset={preset}
            userRole={userRole}
            isLoading={false}
            view={view}
          />

          {/* Level 2: Main Workspace. The rail keeps a 320px floor
              (minmax) so it never squeezes below a usable width on
              narrower lg screens; the main column absorbs the shrink.
              Wording/spacing stay this product's own. */}
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(300px,3fr)]">
            {/* Left 70% Column */}
            <div className="min-w-0 space-y-4 animate-rise" style={riseStyle(1)}>
              <PendingOrders
                dateRange={dateRange}
                preset={preset}
                userRole={userRole}
                isLoading={false}
                view={view}
              />
              <RecentOrders
                dateRange={dateRange}
                preset={preset}
                userRole={userRole}
                isLoading={false}
                view={view}
              />
            </div>

            {/* Right 30% Column (rail, 320px minimum) */}
            <div className="min-w-0 space-y-4 animate-rise" style={riseStyle(2)}>
              <SystemAlerts
                dateRange={dateRange}
                preset={preset}
                userRole={userRole}
                isLoading={false}
                view={view}
              />
              {showActivity && (
                <ActivityLog
                  dateRange={dateRange}
                  preset={preset}
                  userRole={userRole}
                  isLoading={false}
                  view={view}
                />
              )}
              <LowStockAlert
                dateRange={dateRange}
                preset={preset}
                userRole={userRole}
                isLoading={false}
                view={view}
              />
            </div>
          </div>
        </Main>
      )}
    </>
  )
}
