import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { NavUser } from './nav-user'
import { EcoMateLogo } from '@/assets/logo'
import { HeaderChromeContext } from '@/context/header-chrome-provider'
import { useIsMobile } from '@/hooks/use-mobile'
import { useAttendancePresence } from '@/lib/attendance-presence'

type HeaderProps = React.HTMLAttributes<HTMLElement> & {
  fixed?: boolean
  ref?: React.Ref<HTMLElement>
}

export function Header({ className, fixed, children, ...props }: HeaderProps) {
  const [offset, setOffset] = useState(0)
  const isMobile = useIsMobile()
  const clockApplicable = useAttendancePresence((s) => s.clockApplicable)
  // Deterministic first paint (Boss 2026-12-21): clockApplicable is
  // tri-state — cached true/false places the right widget on the very
  // first render; null (first visit) reserves the exact slot with a
  // neutral skeleton. Never account-then-clock swap.
  // Mobile + clock: clock owns the header spot, account lives at the
  // sidebar bottom. No clock → account stays here (never dead space).
  const clockUnknown = clockApplicable === null
  const showAccountInHeader = !isMobile || clockApplicable === false

  useEffect(() => {
    const onScroll = () => {
      setOffset(document.body.scrollTop || document.documentElement.scrollTop)
    }
    document.addEventListener('scroll', onScroll, { passive: true })
    return () => document.removeEventListener('scroll', onScroll)
  }, [])

  // Canvas top bar: 56px, 1px hairline + 2px panel accent line under it.
  // --panel-accent is inherited from the [data-panel] ancestor (set in the layout).
  const scrolling = offset > 10 && fixed

  return (
    <header
      className={cn(
        'z-50 h-12 min-w-0 overflow-visible border-b border-border bg-background/80 backdrop-blur-md supports-[backdrop-filter]:bg-background/70',
        fixed && 'header-fixed peer/header sticky top-0 w-[inherit]',
        className
      )}
      style={{
        boxShadow: `${scrolling ? '0 1px 2px rgb(15 22 48 / 0.06)' : ''}${
          scrolling ? ', ' : ''
        }inset 0 -2px 0 0 var(--panel-accent, transparent)`,
      }}
      {...props}
    >
      <div className='relative flex h-full min-w-0 flex-nowrap items-center gap-2 px-3 sm:gap-3 sm:px-4 [&>*]:min-w-0'>
        <SidebarTrigger className='size-9 shrink-0' />
        <Separator orientation='vertical' className='hidden h-5 shrink-0 md:block' />
        {/* Page-supplied header content is marked "chrome already provided" so
            a screen that still renders its own ThemeSwitch/ProfileDropdown
            collapses to nothing instead of duplicating them. The header's own
            cluster below sits OUTSIDE this provider, so it is unaffected. */}
        <HeaderChromeContext value={true}>
          {children}
        </HeaderChromeContext>
        {/* Mobile centre brand (Boss 2026-12-21): search is icon-only
            on mobile, so the middle is the EcoMate lockup instead of
            dead space. Absolute centre = balanced regardless of the
            left/right cluster widths; desktop keeps its search bar. */}
        <div
          aria-hidden='true'
          data-header-mobile-logo
          className='pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 md:hidden'
        >
          <EcoMateLogo className='size-6 shrink-0 text-primary' />
          <span className='text-[15px] font-bold leading-none tracking-tight text-foreground'>
            EcoMate
          </span>
        </div>
        {/* Right-hand cluster (multi-tenant arrangement, Boss 2026-12-19):
            attendance wizard immediately beside the account wizard at the
            top, sharing one container so the pair reads as a single
            control. Theme switching lives inside the account menu;
            purge-cache floats on desktop and lives inside the account
            menu on mobile. The attendance clock portals into its slot. */}
        {/* No bordered cluster: the clock is a single self-contained
            pill and the account stands beside it — one border total,
            no nested double-border chip (Boss 2026-12-21). */}
        <div className='ms-auto flex w-fit shrink-0 items-center gap-1.5'>
          <div data-attendance-clock-slot className='flex shrink-0 items-center empty:hidden' />
          {clockUnknown && (
            <div
              aria-hidden='true'
              data-clock-slot-skeleton
              className='h-9 w-[4.75rem] shrink-0 animate-pulse rounded-[4px] border border-border/50 bg-muted/40'
            />
          )}
          {showAccountInHeader && <NavUser variant='header' />}
        </div>
      </div>
    </header>
  )
}
