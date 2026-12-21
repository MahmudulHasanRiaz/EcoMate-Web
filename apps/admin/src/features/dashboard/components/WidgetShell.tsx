import type { ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { TONE_SOFT_BADGE, type StatusTone } from '@/components/ui/dashboard'

interface WidgetShellProps {
  title: string
  description?: string
  isLoading: boolean
  error?: Error
  onRetry?: () => void
  children: ReactNode
  className?: string
  action?: ReactNode
  /** Colored header icon badge (chart-card identity). Purely presentational. */
  icon?: ReactNode
  /** Badge tone for the header icon (default info). */
  iconTone?: StatusTone
}

// Height contract: content height by default (mobile single-column and
// stacked rails must never stretch a card to its column). Equal-height
// rows opt in from the parent grid cell at md+ (DashboardGrid wrapper
// `[&>*]:md:h-full`); a shell that is itself a grid item is stretched
// by the grid. Never put h-full here: in a stacked column every card
// would take 100% of the whole column height (huge empty card bug).
export function WidgetShell({ title, description, isLoading, error, onRetry, children, className = '', action, icon, iconTone = 'info' }: WidgetShellProps) {
  if (error) {
    return (
      <Card className={cn('h-auto', className)}>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="empty-state">
            <AlertCircle className="h-8 w-8 text-destructive mb-2" />
            <p className="text-sm text-muted-foreground mb-3">{error.message || 'Failed to load data'}</p>
            {onRetry && (
              <Button variant="outline" size="sm" className="tap-h" onClick={onRetry}>
                <RefreshCw className="h-3 w-3 mr-1" /> Retry
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (isLoading) {
    return (
      <Card className={cn('h-auto', className)}>
        <CardHeader className="pb-3">
          <Skeleton className="h-4 w-32" />
          {description && <Skeleton className="h-3 w-48 mt-1" />}
        </CardHeader>
        <CardContent>
          <Skeleton className="h-28 w-full rounded-[4px] md:h-40" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className={cn('chart-card h-auto', className)}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? <span className={cn('chart-card-header-icon shrink-0 border', TONE_SOFT_BADGE[iconTone])}>{icon}</span> : null}
          <div className="min-w-0">
            <CardTitle className="truncate text-sm font-semibold">{title}</CardTitle>
            {description && <CardDescription className="text-xs">{description}</CardDescription>}
          </div>
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </CardHeader>
      <CardContent className="min-h-0 flex-1">{children}</CardContent>
    </Card>
  )
}
