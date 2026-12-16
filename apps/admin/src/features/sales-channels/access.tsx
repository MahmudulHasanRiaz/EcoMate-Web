import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Lock } from 'lucide-react'

import { useAuthStore } from '@/stores/auth-store'
import { useLicenseStore } from '@/stores/license-store'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  STORES_FEATURE, canManageSalesChannels, canViewSalesChannels, providerLabel,
} from './api'

/**
 * Sales Channels access (marketing access.tsx pattern): reactive gate —
 * the auth store is not persisted, so a route beforeLoad check would
 * bounce admins on hard refresh. Deny by default; backend is authority.
 * Licence: `admin_stores` gates the whole surface (locked + upgrade,
 * Q-L7); each provider micro gates only its own connect card, so a
 * Shopify-only licence still sees WooCommerce/Custom as locked, and
 * existing stores/history stay visible when a micro lapses.
 */
export function useSalesChannelsAccess() {
  const user = useAuthStore((s) => s.auth.user)
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const licenseLoaded = useLicenseStore((s) => s.loaded)
  return {
    user,
    canView: canViewSalesChannels(user),
    canManage: canManageSalesChannels(user),
    licenseLoaded,
    /** True only once the licence is known to lack the key. */
    locked: (feature: string) => licenseLoaded && !hasFeature(feature),
    included: (feature: string) => !licenseLoaded || hasFeature(feature),
  }
}

export function LockedUpgradeCard({ feature, kind }: { feature: string; kind?: string }) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3 p-5">
        <Lock className="h-5 w-5 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {kind
              ? <>{providerLabel(kind)} is not in your licence</>
              : 'Sales Channels is not in your licence'}
          </p>
          <p className="text-sm text-muted-foreground">
            Upgrade your licence to connect and sync this store.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/license-denied" search={{ feature }}>Upgrade licence</Link>
        </Button>
      </CardContent>
    </Card>
  )
}

export function SalesChannelsGate({ title, children }: { title: string; children: ReactNode }) {
  const { user, canView, locked } = useSalesChannelsAccess()
  if (user && canView && !locked(STORES_FEATURE)) return <>{children}</>
  return (
    <>
      <Header fixed>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">{title}</h1>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ThemeSwitch />
          <ProfileDropdown />
        </div>
      </Header>
      <Main>
        {!user ? (
          <Card><CardContent className="p-5">
            <p className="text-sm text-muted-foreground">Checking access…</p>
          </CardContent></Card>
        ) : !canView ? (
          <Card><CardContent className="p-5">
            <p className="text-sm font-medium">Sales Channels is admin-only</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Your account does not have access yet. An admin can grant it
              through an access preset (Sales Channels permissions).
            </p>
          </CardContent></Card>
        ) : (
          <LockedUpgradeCard feature={STORES_FEATURE} />
        )}
      </Main>
    </>
  )
}
