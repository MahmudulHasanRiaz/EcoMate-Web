'use client'

import { useState, useEffect } from 'react'
import { Calendar, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Calendar as CalendarComponent } from '@/components/ui/calendar'
import { useDateFilter } from '../use-date-filter'
import type { DatePresetKey } from '../types'
import { toDhakaDateString } from '@/lib/dhaka-time'

interface PresetOption {
  key: DatePresetKey
  label: string
}

const DISPLAY_PRESETS: PresetOption[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7_days', label: '7D' },
  { key: 'last_30_days', label: '30D' },
  { key: 'this_month', label: 'Month' },
  { key: 'this_quarter', label: 'Quarter' },
  { key: 'all_time', label: 'All' },
]

export function DateFilter() {
  const { preset, dateRange, setPreset, setCustomRange, formatParam } = useDateFilter()
  const [customOpen, setCustomOpen] = useState(false)
  const [startDate, setStartDate] = useState<Date | undefined>(undefined)
  const [endDate, setEndDate] = useState<Date | undefined>(undefined)

  // The resolved range for the active preset, in Dhaka calendar dates.
  // Custom already shows its range inside its own button, so the text is
  // only needed for the named presets (which previously showed no dates
  // at all — the range a dashboard number covers was invisible).
  const resolvedStart = formatParam(dateRange.start)
  const resolvedEnd = formatParam(dateRange.end)
  const resolvedLabel =
    resolvedStart === resolvedEnd ? resolvedStart : `${resolvedStart} – ${resolvedEnd}`
  // Future days can never hold orders — disable them (Dhaka today max),
  // matching the analytics picker. Calendar dates are local-midnight
  // objects, so compare Dhaka date strings, not instants.
  const dhakaToday = toDhakaDateString(new Date())
  const isFutureDay = (d: Date) => toDhakaDateString(d) > dhakaToday
  const shortDay = (d: Date) =>
    new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' }).format(d)
  // Compact actual-date chip, always visible on the same single row
  // (Boss: presets show actual dates; mobile must not waste a second
  // row + orphan date line).
  const compactRange =
    resolvedStart === resolvedEnd
      ? shortDay(dateRange.start)
      : `${shortDay(dateRange.start)} – ${shortDay(dateRange.end)}`

  useEffect(() => {
    if (!customOpen) {
      setStartDate(undefined)
      setEndDate(undefined)
    }
  }, [customOpen])

  return (
    <div className="flex min-w-0 w-full max-w-full flex-row items-center gap-2 xl:w-auto">
      {/* One harmonious row at every width: presets + Custom scroll
          horizontally on mobile (no wrap, no second row), the actual
          date range sits as a fixed chip at the row's end. */}
      <div className="no-scrollbar flex min-h-9 min-w-0 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-[4px] bg-muted p-0.5 text-muted-foreground border border-border/50">
        {DISPLAY_PRESETS.map(p => {
          const isActive = preset === p.key
          return (
            <button
              key={p.key}
              onClick={() => setPreset(p.key)}
              className={`shrink-0 rounded-[4px] px-2.5 py-1.5 min-h-8 text-xs font-semibold transition-colors ${
                isActive
                  ? 'bg-background text-foreground shadow-sm'
                  : 'hover:bg-background/40 hover:text-foreground/90'
              }`}
            >
              {p.label}
            </button>
          )
        })}

        <Popover open={customOpen} onOpenChange={setCustomOpen}>
          <PopoverTrigger asChild>
            <button
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] px-2.5 py-1.5 min-h-8 text-xs font-semibold transition-colors ${
                preset === 'custom'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'hover:bg-background/40 hover:text-foreground/90'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>Custom</span>
              <ChevronDown className="h-3 w-3 opacity-50" />
            </button>
          </PopoverTrigger>
            <PopoverContent className="w-auto max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1rem)] overflow-auto overscroll-contain p-3 sm:p-4" align="end">
            <div className="flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-muted-foreground">Start Date</p>
                  <CalendarComponent
                    mode="single"
                    selected={startDate}
                    onSelect={d => setStartDate(d)}
                    initialFocus
                    className="rounded-md border border-border/50"
                    disabled={isFutureDay}
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-bold text-muted-foreground">End Date</p>
                  <CalendarComponent
                    mode="single"
                    selected={endDate}
                    onSelect={d => setEndDate(d)}
                    disabled={isFutureDay}
                    initialFocus
                    className="rounded-md border border-border/50"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t pt-3 border-border/50">
                <Button variant="outline" size="sm" onClick={() => setCustomOpen(false)} className="text-xs tap-h">
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!startDate || !endDate}
                  onClick={() => {
                    if (startDate && endDate) {
                      const [s, e] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate]
                      setCustomRange(formatParam(s), formatParam(e))
                      setCustomOpen(false)
                    }
                  }}
                  className="text-xs tap-h"
                >
                  Apply Range
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <span
        data-date-range-chip
        className="shrink-0 whitespace-nowrap rounded-[4px] border border-border/50 bg-muted/60 px-2 py-1 text-[11px] font-semibold tabular-nums text-foreground/80"
        title={resolvedLabel}
      >
        {compactRange}
      </span>
    </div>
  )
}
