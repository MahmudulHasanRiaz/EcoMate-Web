import { Link } from '@tanstack/react-router'
import { Globe, MessageSquareText, Plug, RefreshCw, Lock, ArrowRight } from 'lucide-react'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { useLicenseStore } from '@/stores/license-store'

/**
 * Integrations hub. Every entry links to a real surface in this admin
 * (no template catalogue, no invented connected status). Licence-locked
 * integrations stay visible with an upgrade lock; connection state is
 * shown only on the destination page, from real configuration.
 */
const INTEGRATIONS = [
  { name: 'Sales Channels', desc: 'Internal storefront, POS and showrooms, plus external Shopify or WooCommerce stores when licensed.', to: '/op/sales-channels', feature: null, icon: Globe },
  { name: 'Sync Center', desc: 'Watch store sync runs, issues and health for connected channels.', to: '/op/sales-channels/sync-center', feature: 'admin_stores', icon: RefreshCw },
  { name: 'Unified Inbox', desc: 'Messenger, Instagram, WhatsApp and website chat with your own Meta app.', to: '/op/inbox', feature: 'admin_unified_inbox', icon: MessageSquareText },
  { name: 'Marketing Connections', desc: 'Connect your own Meta, Google and TikTok ad accounts.', to: '/op/marketing/connections', feature: null, icon: Plug },
] as const

export function Apps() {
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const licenseLoaded = useLicenseStore((s) => s.loaded)
  return (
    <>
      <Header fixed>
        <GlobalSearchBar className='me-auto' />
        <ThemeSwitch />
        <ProfileDropdown />
      </Header>
      <Main className='flex flex-1 flex-col gap-4'>
        <h1 className='text-xl font-bold tracking-tight'>App Integrations</h1>
        <ul className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
          {INTEGRATIONS.map((app) => {
            const locked = licenseLoaded && app.feature != null && !hasFeature(app.feature)
            const Icon = app.icon
            const inner = (
              <>
                <span className='flex items-center gap-2.5'>
                  <span className='flex size-9 shrink-0 items-center justify-center rounded-md bg-muted'>
                    <Icon className='size-4.5' aria-hidden />
                  </span>
                  <span className='min-w-0 flex-1 truncate font-semibold'>{app.name}</span>
                  {locked ? <Lock className='size-4 shrink-0 text-muted-foreground' aria-label='Locked' /> : <ArrowRight className='size-4 shrink-0 text-muted-foreground' aria-hidden />}
                </span>
                <span className='text-sm text-muted-foreground'>{app.desc}</span>
                {locked && <span className='text-xs font-medium text-muted-foreground'>Upgrade to unlock</span>}
              </>
            )
            const cls = 'flex h-full flex-col gap-2 rounded-lg border bg-card p-4 transition-colors hover:bg-surface-hover'
            return (
              <li key={app.name} className='min-w-0'>
                {locked ? (
                  <Link to='/license-denied' search={{ feature: app.feature ?? '' }} className={cls}>{inner}</Link>
                ) : (
                  <Link to={app.to} className={cls}>{inner}</Link>
                )}
              </li>
            )
          })}
        </ul>
      </Main>
    </>
  )
}
