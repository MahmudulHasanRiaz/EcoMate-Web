'use client'

import { riseStyle } from '@/components/ui/dashboard'
import type { WidgetConfig, WidgetProps } from '../types'

interface DashboardGridProps {
  configs: WidgetConfig[]
  widgetProps: Omit<WidgetProps, 'isLoading' | 'error'>
}

export function DashboardGrid({ configs, widgetProps }: DashboardGridProps) {
  return (
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 md:items-stretch md:gap-4 lg:grid-cols-3 xl:grid-cols-4">
      {configs.map((cfg, i) => {
        const colSpan = cfg.sizes?.xl ?? cfg.defaultSpan
        // Spans apply at every multi-column breakpoint, not xl only:
        // xl-only left the full-width KPI strip in one lg column
        // (1/3 width), squeezing its tiles unreadable on desktop.
        const spanMap: Record<number, string> = {
          2: 'md:col-span-2 lg:col-span-2 xl:col-span-2',
          3: 'md:col-span-2 lg:col-span-3 xl:col-span-3',
          4: 'md:col-span-2 lg:col-span-3 xl:col-span-4',
        }
        const spanClass = spanMap[colSpan] || ''
        return (
          <div key={cfg.id} className={`${spanClass} col-span-1 min-w-0 animate-rise md:h-full [&>*]:md:h-full`} style={riseStyle(i)}>
            <cfg.component
              dateRange={widgetProps.dateRange}
              preset={widgetProps.preset}
              userRole={widgetProps.userRole}
              isLoading={false}
              error={undefined}
            />
          </div>
        )
      })}
    </div>
  )
}
