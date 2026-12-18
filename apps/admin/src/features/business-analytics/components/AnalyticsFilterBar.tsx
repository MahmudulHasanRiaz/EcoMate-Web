'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Calendar as CalendarIcon, ChevronDown, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CHANNEL_OPTIONS, ACQUISITION_OPTIONS } from '@/features/orders/sales-channel-options'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Calendar as CalendarComponent } from '@/components/ui/calendar'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DATE_PRESETS } from '../../dashboard/constants'
import { toDhakaDateString } from '@/lib/dhaka-time'
import { categoriesApi } from '../../categories/api'
import { businessAnalyticsApi } from '../api'
import type { AnalyticsFilters } from '../types'

/** Backend-admissible presets (ANALYTICS_RANGE_PRESETS — no all_time). */
const PRESET_KEYS = ['today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'this_quarter', 'this_year', 'custom'] as const

// Channel FIRST (Boss hierarchy): Website / POS / Messaging / Phone Call.
// The dependent Channel Source follows the channel — never a duplicate
// "Source System" (POS/ECOMMERCE/MANUAL) or legacy sales-channel list
// beside it; those backend filters stay honoured for old links only.
const CHANNEL_ORDER = ['WEBSITE', 'POS', 'MESSAGING', 'PHONE_CALL']
const CANONICAL_CHANNELS = CHANNEL_ORDER
  .map((v) => CHANNEL_OPTIONS.find((c) => c.value === v))
  .filter(Boolean)
  .map((c) => ({ value: c!.value, label: c!.label }))
const CANONICAL_SOURCES = ACQUISITION_OPTIONS.map((a) => ({ value: a.value, label: a.label }))
const WEBSITE_PLATFORMS = [
  { value: 'ECOMMERCE', label: 'EcoMate Website' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'WOOCOMMERCE', label: 'WooCommerce' },
  { value: 'CUSTOM', label: 'Custom Website' },
]
const SEGMENTS = ['new', 'returning', 'vip']
const OUTCOMES = ['delivered', 'returned', 'in_fulfilment', 'cancelled']
const COLLECTION = ['online-collected', 'cod-unavailable']
const titleCase = (s: string) => s.replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** Dependent source fields cleared whenever the channel changes. */
export const CHANNEL_SOURCE_CLEAR: Partial<AnalyticsFilters> = {
  source: undefined,
  salesChannel: undefined,
  channelEntity: undefined,
  sourceSlug: undefined,
  websitePlatform: undefined,
  externalStoreId: undefined,
  showroomId: undefined,
}

/** Website pick (`entity:<domain>` own site | `store:<id>` connected) → filter patch. */
export function websitePickPatch(pick: string | undefined): Partial<AnalyticsFilters> {
  if (!pick) return { channelEntity: undefined, externalStoreId: undefined }
  if (pick.startsWith('store:')) return { externalStoreId: pick.slice(6), channelEntity: undefined }
  return { channelEntity: pick.replace(/^entity:/, ''), externalStoreId: undefined }
}

/**
 * Latest selectable custom-range day: today in Asia/Dhaka (the business
 * day every preset and the backend range use), expressed as a local
 * calendar date so the picker disables the Dhaka-tomorrow label in any
 * browser timezone. Analytics only ever describes days that have
 * happened — a future start/end is never a valid range.
 */
export function analyticsMaxDate(now: Date = new Date()): Date {
  const [year, month, day] = toDhakaDateString(now).split('-').map(Number)
  return new Date(year, month - 1, day)
}

/** Clamp a picked day to {@link analyticsMaxDate}; undefined stays undefined. */
export function clampAnalyticsDate(
  date: Date | undefined,
  now: Date = new Date(),
): Date | undefined {
  if (!date) return date
  const max = analyticsMaxDate(now)
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  return day > max ? max : date
}

/**
 * Dhaka "YYYY-MM-DD" for a picked day, clamped so it can never be after
 * Dhaka today — defence in depth behind the calendar's disabled future
 * days (keyboard/programmatic selection, a range left open past
 * midnight Dhaka).
 */
export function toClampedDhakaDateString(date: Date, now: Date = new Date()): string {
  const today = toDhakaDateString(now)
  const max = analyticsMaxDate(now)
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  if (day >= max) return today
  const picked = toDhakaDateString(date)
  return picked > today ? today : picked
}

interface Props {
  value: AnalyticsFilters
  onChange: (next: AnalyticsFilters) => void
}

function DimSelect({
  label,
  value,
  options,
  onPick,
  placeholder,
  loading,
  disabled,
}: {
  label: string
  value?: string
  options: { value: string; label: string }[]
  onPick: (v: string | undefined) => void
  placeholder: string
  /** Async options still loading — trigger shows "Loading…" instead of a silent "All". */
  loading?: boolean
  disabled?: boolean
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <Select value={value ?? '__all'} disabled={disabled || loading} onValueChange={(v) => onPick(v === '__all' ? undefined : v)}>
        <SelectTrigger className="tap-h h-10 w-36 cursor-pointer text-xs">
          <SelectValue placeholder={loading ? 'Loading…' : placeholder} />
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-2rem)]">
          <SelectItem value="__all" className="whitespace-normal break-words">{loading ? 'Loading…' : placeholder}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="whitespace-normal break-words">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}

function FreeInput({
  label,
  value,
  onPick,
  placeholder,
}: {
  label: string
  value?: string
  onPick: (v: string | undefined) => void
  placeholder: string
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <input
        value={value ?? ''}
        onChange={(e) => onPick(e.target.value || undefined)}
        placeholder={placeholder}
        className="tap-h h-10 w-36 rounded-md border border-input bg-background px-2 text-xs text-foreground"
      />
    </label>
  )
}

/**
 * Overview filter bar (§4.1). Date preset + custom via DATE_PRESETS; every
 * dimension lands in the backend query — no client-only filtering. No Store:
 * the dimension does not exist (F7). Warehouse is inventory-scoped, so it is
 * not offered here.
 */
export function AnalyticsFilterBar({ value, onChange }: Props) {
  const set = (patch: Partial<AnalyticsFilters>) => onChange({ ...value, ...patch })
  const [customOpen, setCustomOpen] = useState(false)
  const [startDate, setStartDate] = useState<Date | undefined>(undefined)
  const [endDate, setEndDate] = useState<Date | undefined>(undefined)
  // Recomputed per render so a popover opened after Dhaka midnight
  // never keeps yesterday's ceiling.
  const maxDate = analyticsMaxDate()

  const { data: categories, isPending: categoriesPending } = useQuery({
    queryKey: ['filter-bar-categories'],
    // GET /categories returns a bare array (not a paginated envelope).
    queryFn: () => categoriesApi.list({ perPage: 100 }).then((r) => r.data),
    staleTime: 5 * 60_000,
  })

  const { data: filterOptions, isPending: optionsPending } = useQuery({
    queryKey: ['analytics-filter-options'],
    queryFn: () => businessAnalyticsApi.getFilterOptions().then((r) => r.data),
    staleTime: 5 * 60_000,
  })

  const presets = DATE_PRESETS.filter((p) => (PRESET_KEYS as readonly string[]).includes(p.key) && p.key !== 'custom')
  const activeCount = [value.channel, value.channelEntity, value.sourceSlug, value.websitePlatform, value.externalStoreId, value.showroomId, value.acquisitionType, value.marketingSource, value.paymentMethod, value.categoryId, value.location, value.customerSegment, value.deliveryOutcome, value.collectionStatus].filter(Boolean).length
  // Secondary dims live behind "More filters" — their active count badges the trigger.
  const hiddenActive = [value.collectionStatus, value.categoryId, value.marketingSource, value.paymentMethod, value.location].filter(Boolean).length
  const websites = (filterOptions?.websites ?? []).filter((w) => !value.websitePlatform || w.platform === value.websitePlatform)
  const websitePick = value.externalStoreId ? `store:${value.externalStoreId}` : value.channelEntity && value.channel === 'WEBSITE' ? `entity:${value.channelEntity}` : undefined
  const messagingPages = (filterOptions?.messagingPages ?? []).filter((pg) => !value.sourceSlug || pg.sourceSlug === value.sourceSlug)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="inline-flex min-h-9 flex-wrap items-center gap-1 rounded-xl bg-muted p-1 text-muted-foreground border border-border/50 sm:flex-nowrap sm:gap-0">
          {presets.map((p) => (
            <button
              key={p.key}
              onClick={() => set({ preset: p.key, startDate: undefined, endDate: undefined })}
              className={`rounded-lg px-3 py-1.5 min-h-8 cursor-pointer text-xs font-bold transition-all duration-200 ${
                value.preset === p.key ? 'bg-background text-foreground shadow-sm' : 'hover:bg-background/40 hover:text-foreground/90'
              }`}
            >
              {p.label}
            </button>
          ))}
          <Popover open={customOpen} onOpenChange={setCustomOpen}>
            <PopoverTrigger asChild>
              <button
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 min-h-8 cursor-pointer text-xs font-bold transition-all duration-200 ${
                  value.preset === 'custom' ? 'bg-background text-foreground shadow-sm' : 'hover:bg-background/40 hover:text-foreground/90'
                }`}
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                <span>{value.preset === 'custom' && value.startDate && value.endDate ? `${value.startDate} – ${value.endDate}` : 'Custom'}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto max-w-[calc(100vw-2rem)] p-4" align="start">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-muted-foreground">Start Date</p>
                    <CalendarComponent mode="single" selected={startDate} onSelect={(d) => setStartDate(clampAnalyticsDate(d))} disabled={{ after: maxDate }} endMonth={maxDate} className="rounded-md border border-border/50" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-muted-foreground">End Date</p>
                    <CalendarComponent mode="single" selected={endDate} onSelect={(d) => setEndDate(clampAnalyticsDate(d))} disabled={{ after: maxDate }} endMonth={maxDate} className="rounded-md border border-border/50" />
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
                        set({ preset: 'custom', startDate: toClampedDhakaDateString(startDate), endDate: toClampedDhakaDateString(endDate) })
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
        {activeCount > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            className="tap-h text-xs"
            onClick={() => onChange({ preset: value.preset, startDate: value.startDate, endDate: value.endDate, granularity: value.granularity })}
          >
            <X className="h-3 w-3 mr-1" /> Clear ({activeCount})
          </Button>
        ) : null}
      </div>
      <Collapsible className="flex flex-col gap-2">
        <div className="flex items-end gap-2 flex-wrap">
          {/* 1) Channel first. */}
          <DimSelect label="Channel" value={value.channel} placeholder="All channels" options={CANONICAL_CHANNELS} onPick={(v) => set({ ...CHANNEL_SOURCE_CLEAR, channel: v })} />
          {/* 2) Channel Source, dependent on the channel. */}
          {value.channel === 'WEBSITE' ? (
            <>
              <DimSelect label="Platform" value={value.websitePlatform} placeholder="All platforms" options={WEBSITE_PLATFORMS} onPick={(v) => set({ websitePlatform: v, channelEntity: undefined, externalStoreId: undefined })} />
              <DimSelect label="Website" value={websitePick} placeholder="All websites" loading={optionsPending && !filterOptions} options={websites} onPick={(v) => set(websitePickPatch(v))} />
            </>
          ) : null}
          {value.channel === 'MESSAGING' ? (
            <>
              <DimSelect label="Platform" value={value.sourceSlug} placeholder="All platforms" loading={optionsPending && !filterOptions} options={filterOptions?.messagingPlatforms ?? []} onPick={(v) => set({ sourceSlug: v, channelEntity: undefined })} />
              <DimSelect label="Page / Account" value={value.channelEntity} placeholder="All pages" loading={optionsPending && !filterOptions} options={messagingPages.map((pg) => ({ value: pg.name, label: pg.name }))} onPick={(v) => set({ channelEntity: v })} />
            </>
          ) : null}
          {value.channel === 'POS' ? (
            <DimSelect label="Showroom" value={value.showroomId} placeholder="All showrooms" loading={optionsPending && !filterOptions} options={filterOptions?.showrooms ?? []} onPick={(v) => set({ showroomId: v })} />
          ) : null}
          {/* 3) Acquisition, then customer/delivery dims. */}
          <DimSelect label="Acquisition" value={value.acquisitionType} placeholder="Any acquisition" options={CANONICAL_SOURCES} onPick={(v) => set({ acquisitionType: v })} />
          <DimSelect label="Segment" value={value.customerSegment} placeholder="All segments" options={SEGMENTS.map((s) => ({ value: s, label: titleCase(s) }))} onPick={(v) => set({ customerSegment: v })} />
          <DimSelect label="Delivery Outcome" value={value.deliveryOutcome} placeholder="All outcomes" options={OUTCOMES.map((s) => ({ value: s, label: titleCase(s) }))} onPick={(v) => set({ deliveryOutcome: v })} />
          <CollapsibleTrigger asChild>
            <Button variant="outline" size="sm" className="tap-h h-10 cursor-pointer text-xs">
              More filters{hiddenActive > 0 ? ` (${hiddenActive})` : ''}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="flex items-end gap-2 flex-wrap">
          <DimSelect label="Collection" value={value.collectionStatus} placeholder="All" options={COLLECTION.map((s) => ({ value: s, label: titleCase(s) }))} onPick={(v) => set({ collectionStatus: v })} />
          <DimSelect
            label="Category"
            value={value.categoryId}
            placeholder="All categories"
            loading={categoriesPending && !categories}
            options={(categories ?? []).map((c) => ({ value: c.id, label: c.name }))}
            onPick={(v) => set({ categoryId: v })}
          />
          <FreeInput label="Marketing Source" value={value.marketingSource} onPick={(v) => set({ marketingSource: v })} placeholder="slug / utm_source" />
          <FreeInput label="Payment Method" value={value.paymentMethod} onPick={(v) => set({ paymentMethod: v })} placeholder="gateway code" />
          <FreeInput label="Location" value={value.location} onPick={(v) => set({ location: v })} placeholder="city / state / zip" />
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
