import type { ReactNode } from 'react'
import { Info, Lock } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useLicenseStore } from '@/stores/license-store'
import { CHANNEL_COLORS, CHANNEL_LABELS, INBOX_FEATURE, type InboxChannel } from './api'

/** Brand-colour channel badge (compact, 4px radius via rounded token). */
export function ChannelBadge({ channel }: { channel: string }) {
  const key = channel as InboxChannel
  const color = CHANNEL_COLORS[key] ?? '#64748B'
  const label = CHANNEL_LABELS[key] ?? channel
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none text-white"
      style={{ backgroundColor: color }}
    >
      {label}
    </span>
  )
}

/** Info behind a popover — never an explanatory subtitle (Boss rule). */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 text-sm">{children}</PopoverContent>
    </Popover>
  )
}

/**
 * Licence gate for inbox surfaces: locked + upgrade state when
 * `admin_unified_inbox` is not in the licence (Q-L7). Renders nothing
 * until the licence loads, so licensed users never see a lock flash.
 */
export function InboxGate({ children }: { children: ReactNode }) {
  const loaded = useLicenseStore((s) => s.loaded)
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  if (!loaded) return null
  if (hasFeature(INBOX_FEATURE)) return <>{children}</>
  return (
    <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded bg-muted text-muted-foreground">
        <Lock className="h-5 w-5" />
      </span>
      <p className="mt-3 text-base font-semibold">Unified Inbox</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        Unified Inbox is not included in your current plan.
      </p>
      <Button asChild className="mt-4 h-8 px-3">
        <a href={`/license-denied?feature=${INBOX_FEATURE}`}>Upgrade</a>
      </Button>
    </div>
  )
}

/** Per-channel locked row note (micro add-on not in licence). */
export function ChannelLockedNote({ channel, feature }: { channel: string; feature: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Lock className="h-3.5 w-3.5 shrink-0" />
      <span>
        {channel} inbox is not included in your current plan.{' '}
        <a
          href={`/license-denied?feature=${feature}`}
          className="font-medium text-primary hover:underline"
        >
          Upgrade
        </a>
      </span>
    </p>
  )
}
