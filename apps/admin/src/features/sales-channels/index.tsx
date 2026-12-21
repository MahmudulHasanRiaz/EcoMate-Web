import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Globe, Lock, MapPin, MessageSquareText, Phone, Plus, RefreshCw, Search, Store, Users } from 'lucide-react'

import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { LockedUpgradeCard, SalesChannelsGate, useSalesChannelsAccess } from './access'
import { getPosUrl } from '@/lib/utils'
import { ConnectStoreDialog } from './connect-dialog'
import {
  PROVIDERS, apiErrorMessage, channelVisibility, fmtDateTime, isProblemStore, providerFeature,
  providerLabel, salesChannelsApi, storeStatusLabel, storeStatusVariant,
  type StoreResponse,
} from './api'

/**
 * Sales Channels list (ST identity: Header/Main/Card/Table-less rows,
 * marketing-connections look — not the MT channel-pages brand scope).
 * Existing stores stay visible when a provider micro lapses; only
 * connecting that provider is locked (Q-L7). Config-gated: no store
 * data, counts or sync claims are invented — absent fields hide.
 */
export function SalesChannelsPage() {
  return (
    <SalesChannelsGate title="Sales Channels">
      <SalesChannelsList />
    </SalesChannelsGate>
  )
}

function SalesChannelsList() {
  const queryClient = useQueryClient()
  const { canManage, canView, locked, included } = useSalesChannelsAccess()
  // Channel-wise entitlement (MT parity): each surface follows its own
  // licence key; unknown licence (not loaded) shows all, no flash-hide.
  const vis = channelVisibility(included)
  const externalLocked = !vis.externalWebsites
  const [dialogOpen, setDialogOpen] = useState(false)
  const [disconnectStore, setDisconnectStore] = useState<StoreResponse | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'problems' | 'connected' | 'disconnected'>('all')

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['sales-channel-stores'],
    queryFn: salesChannelsApi.list,
    // External-store API is licence-gated in the backend; never call it
    // when only internal channels are licensed.
    enabled: canView && !externalLocked,
  })
  const stores = useMemo(
    () => (data ?? []).filter((s) => s.kind !== 'NATIVE'),
    [data],
  )
  const rows = stores
    .filter((s) => filter === 'all' ? true
      : filter === 'problems' ? isProblemStore(s)
      : filter === 'connected' ? s.status === 'CONNECTED'
      : s.status === 'DISCONNECTED')
    .filter((s) => (s.name + (s.domainNormalised ?? '')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(isProblemStore(b)) - Number(isProblemStore(a))
      || a.name.localeCompare(b.name))

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['sales-channel-stores'] })
  const syncAll = useMutation({
    mutationFn: (scope: 'PRODUCT' | 'ORDER_INGEST') => salesChannelsApi.syncAll(scope),
    onSuccess: () => { toast.success('Sync started'); invalidate() },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Sync failed')),
  })
  const disconnect = useMutation({
    mutationFn: (id: string) => salesChannelsApi.disconnect(id),
    onSuccess: () => {
      toast.success('Store disconnected — identity, mappings and history retained')
      setDisconnectStore(null); invalidate()
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Disconnect failed')),
  })
  const toggleSync = useMutation({
    mutationFn: (s: StoreResponse) =>
      salesChannelsApi.update(s.id, { autoSyncEnabled: !s.autoSyncEnabled }),
    onSuccess: invalidate,
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Could not update sync setting')),
  })

  const anyProviderIncluded = PROVIDERS.some((p) => !locked(p.feature))

  return (
    <>
      <Header fixed>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">Sales Channels</h1>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ThemeSwitch />
          <ProfileDropdown />
        </div>
      </Header>
      <Main>
        <div className="space-y-4">
          {/* Mobile: header title is hidden (centre-logo overlap), so the
              page name lives in content; aria-hidden because the header
              h1 remains the accessible heading (sr-only below md). */}
          <h1 aria-hidden="true" className="text-lg font-semibold md:hidden">
            Sales Channels
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">
              {externalLocked ? 'Internal channels' : isLoading ? 'Loading stores…' : (
                <>
                  {stores.filter((s) => s.status === 'CONNECTED').length} connected
                  {' · '}{stores.filter(isProblemStore).length} need attention
                  {' · '}{stores.length} stores total
                </>
              )}
            </p>
            <div className="ml-auto flex flex-wrap gap-2">
              {!externalLocked && (
              <Button asChild variant="outline">
                <Link to="/op/sales-channels/sync-center">Sync Center</Link>
              </Button>
              )}
              {canManage && !externalLocked && (
                <>
                  <Button variant="outline" disabled={syncAll.isPending || !stores.length}
                    onClick={() => syncAll.mutate('PRODUCT')}>
                    <RefreshCw className="h-4 w-4" /> Sync all products
                  </Button>
                  <Button variant="outline" disabled={syncAll.isPending || !stores.length}
                    onClick={() => syncAll.mutate('ORDER_INGEST')}>
                    <RefreshCw className="h-4 w-4" /> Sync all orders
                  </Button>
                  <Button disabled={!anyProviderIncluded} onClick={() => setDialogOpen(true)}>
                    <Plus className="h-4 w-4" /> Connect store
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Overview: one card per entitled channel (MT surfaces). */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {vis.website && (
              <Card><CardContent className="space-y-2 p-4">
                <Globe className="h-5 w-5 text-muted-foreground" />
                <p className="font-medium">Website</p>
                <p className="text-sm text-muted-foreground">
                  {vis.internalWebsite && vis.externalWebsites
                    ? 'Your internal storefront and connected external websites.'
                    : vis.internalWebsite
                      ? 'Your internal EcoMate storefront.'
                      : 'Connected external websites.'}
                </p>
                <Button asChild size="sm" variant="outline"><a href="#website">Open</a></Button>
              </CardContent></Card>
            )}
            {vis.messaging && (
              <Card><CardContent className="space-y-2 p-4">
                <MessageSquareText className="h-5 w-5 text-muted-foreground" />
                <p className="font-medium">Messaging</p>
                <p className="text-sm text-muted-foreground">Messenger, Instagram, WhatsApp and website chat in one inbox.</p>
                <Button asChild size="sm" variant="outline"><Link to="/op/inbox">Open inbox</Link></Button>
              </CardContent></Card>
            )}
            <Card><CardContent className="space-y-2 p-4">
              <Phone className="h-5 w-5 text-muted-foreground" />
              <p className="font-medium">Phone Call</p>
              <p className="text-sm text-muted-foreground">Take orders over the phone and create them manually.</p>
              <Button asChild size="sm" variant="outline"><Link to="/op/orders/create">Create phone order</Link></Button>
            </CardContent></Card>
            {vis.pos && (
              <Card><CardContent className="space-y-2 p-4">
                <Store className="h-5 w-5 text-muted-foreground" />
                <p className="font-medium">POS</p>
                <p className="text-sm text-muted-foreground">Point of sale terminal for showrooms.</p>
                <Button asChild size="sm" variant="outline">
                  <a href={getPosUrl()} target="_blank" rel="noreferrer">Open POS</a>
                </Button>
              </CardContent></Card>
            )}
          </div>

          {vis.pos && (
            <section id="pos" className="space-y-3">
              <h2 className="text-base font-semibold">POS &amp; Showrooms</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { title: 'Showrooms', desc: 'Showroom list, branches and locations.', to: '/mon/settings/store-locations', icon: MapPin },
                  { title: 'Staff', desc: 'Showroom and channel staff access.', to: '/hr/employees', icon: Users },
                ].map((c) => (
                  <Card key={c.title}><CardContent className="space-y-2 p-4">
                    <c.icon className="h-5 w-5 text-muted-foreground" />
                    <p className="font-medium">{c.title}</p>
                    <p className="text-sm text-muted-foreground">{c.desc}</p>
                    <Button asChild size="sm" variant="outline"><Link to={c.to}>Open</Link></Button>
                  </CardContent></Card>
                ))}
              </div>
            </section>
          )}

          {vis.website && (
            <section id="website" className="space-y-3">
              <h2 className="text-base font-semibold">Website</h2>
              {vis.internalWebsite && (
                <Card><CardContent className="flex flex-wrap items-center gap-3 p-4">
                  <Globe className="h-5 w-5 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">Internal Website</p>
                    <p className="text-sm text-muted-foreground">Your internal EcoMate storefront — view and manage your website.</p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/mon/settings/storefront">Manage website</Link>
                  </Button>
                </CardContent></Card>
              )}
            </section>
          )}

          {vis.website && externalLocked && <LockedUpgradeCard feature="admin_stores" />}

          {!externalLocked && PROVIDERS.filter((p) => locked(p.feature)).map((p) => (
            <LockedUpgradeCard key={p.kind} feature={p.feature} kind={p.kind} />
          ))}

          {!externalLocked && (<>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input type="search" autoComplete="off" className="pl-8"
                placeholder="Search stores…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {([
              ['all', 'All'], ['problems', 'Problems'],
              ['connected', 'Connected'], ['disconnected', 'Disconnected'],
            ] as const).map(([value, label]) => (
              <Button key={value} size="sm" variant={filter === value ? 'default' : 'outline'}
                onClick={() => setFilter(value)}>{label}</Button>
            ))}
          </div>

          <Card>
            <CardContent className="p-0">
              {isLoading ? (
                <div className="p-5"><EcoMateLoader /></div>
              ) : isError ? (
                <div className="space-y-2 p-5">
                  <p className="text-sm text-muted-foreground">Could not load stores.</p>
                  <Button variant="outline" size="sm" onClick={() => refetch()}>Retry</Button>
                </div>
              ) : !rows.length ? (
                <p className="p-5 text-center text-sm text-muted-foreground">
                  {stores.length
                    ? 'No stores match. Try a different search or filter.'
                    : 'No external store connected yet. Connect your Shopify, WooCommerce or Custom store to sync products, stock and orders.'}
                </p>
              ) : rows.map((store) => {
                const feature = providerFeature(store.kind)
                const providerLocked = !!feature && locked(feature)
                return (
                  <div key={store.id}
                    className="flex flex-wrap items-center gap-3 border-b p-4 last:border-0">
                    <div className="min-w-0 flex-1">
                      <Link to="/op/sales-channels/stores/$id" params={{ id: store.id }}
                        className="font-medium hover:underline">
                        {store.name}
                      </Link>
                      <p className="truncate text-sm text-muted-foreground">
                        {store.domainNormalised ?? '—'} · {providerLabel(store.kind)}
                        {providerLocked && (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Lock className="h-3.5 w-3.5" /> Not in your licence
                          </span>
                        )}
                      </p>
                      {store.lastError && isProblemStore(store) && (
                        <p className="break-words text-xs text-destructive">{store.lastError}</p>
                      )}
                    </div>
                    <div className="text-right text-sm">
                      <Badge variant={storeStatusVariant(store)}>{storeStatusLabel(store)}</Badge>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Last sync: {fmtDateTime(store.lastSyncAt)}
                      </p>
                      {(store.productsCount != null || store.ordersToday != null) && (
                        <p className="text-xs text-muted-foreground">
                          {store.productsCount != null && `${store.productsCount} products`}
                          {store.productsCount != null && store.ordersToday != null && ' · '}
                          {store.ordersToday != null && `${store.ordersToday} orders today`}
                        </p>
                      )}
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={providerLocked}
                          onClick={() => toggleSync.mutate(store)}>
                          {store.autoSyncEnabled ? 'Pause sync' : 'Resume sync'}
                        </Button>
                        {store.status !== 'DISCONNECTED' && (
                          <Button size="sm" variant="ghost" className="text-destructive"
                            onClick={() => setDisconnectStore(store)}>
                            Disconnect
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </CardContent>
          </Card>
          </>)}
        </div>
      </Main>

      <ConnectStoreDialog open={dialogOpen} onOpenChange={setDialogOpen} />
      <AlertDialog open={disconnectStore !== null}
        onOpenChange={(v) => { if (!v) setDisconnectStore(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {disconnectStore ? `Disconnect ${disconnectStore.name}?` : 'Disconnect store?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Syncing will stop and webhooks will be rejected. Identity,
              credentials, mappings, orders and history are retained for reconnect.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={disconnect.isPending}
              onClick={() => disconnectStore && disconnect.mutate(disconnectStore.id)}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
