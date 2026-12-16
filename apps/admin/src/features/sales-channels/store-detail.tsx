import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Eye, EyeOff, RefreshCw } from 'lucide-react'

import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { productsApi } from '@/features/products/api'
import { LockedUpgradeCard, SalesChannelsGate, useSalesChannelsAccess } from './access'
import {
  apiErrorMessage, buildCredentials, defaultImportAction, fmtDateTime,
  providerFeature, providerLabel, salesChannelsApi, storeStatusLabel,
  storeStatusVariant, type ExternalKind, type ImportDecision,
} from './api'

/**
 * Store detail: status + reconnect (masked BYO credentials, never
 * prefilled), product assignment (availability + per-product sync),
 * and remote-catalog import (create/link/skip decisions). A lapsed
 * provider micro locks actions but keeps history readable (Q-L7).
 */
export function StoreDetailPage({ id }: { id: string }) {
  return (
    <SalesChannelsGate title="Store">
      <StoreDetail id={id} />
    </SalesChannelsGate>
  )
}

function StoreDetail({ id }: { id: string }) {
  const queryClient = useQueryClient()
  const { canManage, locked } = useSalesChannelsAccess()
  const [tab, setTab] = useState<'products' | 'import'>('products')
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [showSecret, setShowSecret] = useState(false)

  const store = useQuery({
    queryKey: ['sales-channel-store', id],
    queryFn: () => salesChannelsApi.detail(id),
  })
  const feature = store.data ? providerFeature(store.data.kind) : null
  const providerLocked = !!feature && locked(feature)
  const canAct = canManage && !providerLocked

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['sales-channel-store', id] })
    queryClient.invalidateQueries({ queryKey: ['sales-channel-stores'] })
    queryClient.invalidateQueries({ queryKey: ['sales-channel-store-products', id] })
  }
  const syncNow = useMutation({
    mutationFn: (scope: 'PRODUCT' | 'ORDER_INGEST') => salesChannelsApi.syncStore(id, scope),
    onSuccess: () => { toast.success('Sync started'); invalidate() },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Sync failed')),
  })
  const reconnect = useMutation({
    mutationFn: () => {
      const s = store.data!
      const creds = buildCredentials(
        s.kind as ExternalKind, s.domainNormalised ?? '', key, secret,
      )
      return s.status === 'DISCONNECTED'
        ? salesChannelsApi.reconnect(id, creds)
        : salesChannelsApi.rotateCredentials(id, creds).then(() => s)
    },
    onSuccess: () => {
      toast.success('Credentials saved')
      setKey(''); setSecret(''); invalidate()
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Could not save credentials')),
  })

  return (
    <>
      <Header fixed>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">{store.data?.name ?? 'Store'}</h1>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ThemeSwitch />
          <ProfileDropdown />
        </div>
      </Header>
      <Main>
        {store.isLoading ? <EcoMateLoader />
        : store.isError || !store.data ? (
          <Card><CardContent className="space-y-2 p-5">
            <p className="text-sm text-muted-foreground">Could not load this store.</p>
            <Button size="sm" variant="outline" onClick={() => store.refetch()}>Retry</Button>
          </CardContent></Card>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="outline">
                <Link to="/op/sales-channels">Sales Channels</Link>
              </Button>
              <Badge variant={storeStatusVariant(store.data)}>
                {storeStatusLabel(store.data)}
              </Badge>
              <span className="text-sm text-muted-foreground">
                {store.data.domainNormalised ?? '—'} · {providerLabel(store.data.kind)}
                {' · Last sync: '}{fmtDateTime(store.data.lastSyncAt)}
              </span>
              {canAct && (
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" disabled={syncNow.isPending}
                    onClick={() => syncNow.mutate('PRODUCT')}>
                    <RefreshCw className="h-4 w-4" /> Sync products
                  </Button>
                  <Button size="sm" variant="outline" disabled={syncNow.isPending}
                    onClick={() => syncNow.mutate('ORDER_INGEST')}>
                    <RefreshCw className="h-4 w-4" /> Sync orders
                  </Button>
                </div>
              )}
            </div>
            {store.data.lastError && (
              <p className="break-words text-sm text-destructive">{store.data.lastError}</p>
            )}
            {providerLocked && feature && (
              <LockedUpgradeCard feature={feature} kind={store.data.kind} />
            )}

            {canManage && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    {store.data.status === 'DISCONNECTED' ? 'Reconnect store' : 'Update credentials'}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="sc-reconnect-key">New key / Client ID</Label>
                      <Input id="sc-reconnect-key" autoComplete="off" autoCapitalize="none"
                        spellCheck={false} value={key}
                        onChange={(e) => setKey(e.target.value)}
                        placeholder="Paste new key" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="sc-reconnect-secret">New secret</Label>
                      <div className="flex gap-2">
                        <Input id="sc-reconnect-secret"
                          type={showSecret ? 'text' : 'password'}
                          autoComplete="new-password" autoCapitalize="none" spellCheck={false}
                          value={secret} onChange={(e) => setSecret(e.target.value)}
                          placeholder="Paste new secret" />
                        <Button type="button" variant="outline" size="icon"
                          aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                          onClick={() => setShowSecret((v) => !v)}>
                          {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </Button>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Saved credentials are never shown. Paste both values from your
                    own store/app to replace them.
                  </p>
                  <Button disabled={!canAct || !key.trim() || !secret.trim() || reconnect.isPending}
                    onClick={() => reconnect.mutate()}>
                    {store.data.status === 'DISCONNECTED' ? 'Reconnect' : 'Save credentials'}
                  </Button>
                </CardContent>
              </Card>
            )}

            <div className="flex gap-2">
              {([['products', 'Assigned products'], ['import', 'Import products']] as const)
                .map(([value, label]) => (
                  <Button key={value} size="sm"
                    variant={tab === value ? 'default' : 'outline'}
                    onClick={() => setTab(value)}>{label}</Button>
                ))}
            </div>
            {tab === 'products'
              ? <AssignedProducts storeId={id} canAct={canAct} />
              : <ImportProducts storeId={id} canAct={canAct} />}
          </div>
        )}
      </Main>
    </>
  )
}

function AssignedProducts({ storeId, canAct }: { storeId: string; canAct: boolean }) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignSearch, setAssignSearch] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})

  const products = useQuery({
    queryKey: ['sales-channel-store-products', storeId, page, search],
    queryFn: () => salesChannelsApi.storeProducts(storeId, {
      page, perPage: 25, search: search || undefined,
    }),
  })
  const catalog = useQuery({
    queryKey: ['sales-channel-assign-catalog', assignSearch],
    queryFn: () => productsApi.list({
      page: 1, perPage: 25, search: assignSearch || undefined, status: 'active',
    }).then((r) => r.data),
    enabled: assignOpen,
  })
  const invalidate = () => queryClient.invalidateQueries({
    queryKey: ['sales-channel-store-products', storeId],
  })
  const setAvailable = useMutation({
    mutationFn: ({ productId, available }: { productId: string; available: boolean }) =>
      salesChannelsApi.setAvailability(productId, storeId, available),
    onSuccess: () => { toast.success('Assignment updated'); invalidate() },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Assignment failed')),
  })
  const assignSelected = useMutation({
    mutationFn: async () => {
      const ids = Object.keys(selected).filter((k) => selected[k])
      for (const pid of ids) await salesChannelsApi.setAvailability(pid, storeId, true)
      return ids.length
    },
    onSuccess: (count) => {
      toast.success(`${count} products assigned`)
      setSelected({}); setAssignOpen(false); invalidate()
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Assign failed')),
  })
  const syncOne = useMutation({
    mutationFn: (productId: string) => salesChannelsApi.syncProduct(storeId, productId),
    onSuccess: () => { toast.success('Product sync started'); invalidate() },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Product sync failed')),
  })

  const counts = products.data?.counts
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Assigned products</CardTitle>
        {counts && (
          <p className="text-sm text-muted-foreground">
            {counts.synced} synced · {counts.pending} pending · {counts.failed} failed
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input type="search" autoComplete="off" className="min-w-52 flex-1"
            placeholder="Search name or SKU…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
          {canAct && (
            <Button variant="outline" onClick={() => setAssignOpen((v) => !v)}>
              Assign products
            </Button>
          )}
        </div>

        {assignOpen && canAct && (
          <div className="space-y-2 rounded-lg border p-3">
            <Input type="search" autoComplete="off" placeholder="Search products to assign…"
              value={assignSearch} onChange={(e) => setAssignSearch(e.target.value)} />
            {catalog.isLoading ? <EcoMateLoader />
            : !(catalog.data?.data ?? []).length
              ? <p className="text-sm text-muted-foreground">No products match.</p>
              : (catalog.data?.data ?? []).map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={!!selected[p.id]}
                    onCheckedChange={(v) => setSelected((s) => ({ ...s, [p.id]: v === true }))} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="text-xs text-muted-foreground">{p.sku ?? '—'}</span>
                </label>
              ))}
            <Button size="sm" disabled={!Object.values(selected).some(Boolean) || assignSelected.isPending}
              onClick={() => assignSelected.mutate()}>
              Assign selected
            </Button>
          </div>
        )}

        {products.isLoading ? <EcoMateLoader />
        : products.isError ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Could not load assigned products.</p>
            <Button size="sm" variant="outline" onClick={() => products.refetch()}>Retry</Button>
          </div>
        ) : !(products.data?.data ?? []).length ? (
          <p className="text-center text-sm text-muted-foreground">
            No products assigned to this store yet.
          </p>
        ) : (products.data?.data ?? []).map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 border-b pb-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{p.name}</p>
              <p className="text-xs text-muted-foreground">
                {p.sku ?? '—'}{p.reason ? ` · ${p.reason}` : ''}
              </p>
            </div>
            <Badge variant={p.syncState === 'synced' ? 'success'
              : p.syncState === 'failed' ? 'danger' : 'warning'}>
              {p.syncState}
            </Badge>
            <Badge variant={p.assigned ? 'info' : 'outline'}>
              {p.assigned ? 'Assigned' : 'Not assigned'}
            </Badge>
            {canAct && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={syncOne.isPending}
                  onClick={() => syncOne.mutate(p.id)}>Sync now</Button>
                <Button size="sm" variant="ghost" disabled={setAvailable.isPending}
                  onClick={() => setAvailable.mutate({ productId: p.id, available: !p.assigned })}>
                  {p.assigned ? 'Unassign' : 'Assign'}
                </Button>
              </div>
            )}
          </div>
        ))}
        {!!products.data && products.data.meta.totalPages > 1 && (
          <div className="flex items-center gap-2 text-sm">
            <span className="flex-1 text-muted-foreground">
              Page {page} of {products.data.meta.totalPages}
            </span>
            <Button size="sm" variant="outline" disabled={page <= 1}
              onClick={() => setPage(page - 1)}>Prev</Button>
            <Button size="sm" variant="outline"
              disabled={page >= products.data.meta.totalPages}
              onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ImportProducts({ storeId, canAct }: { storeId: string; canAct: boolean }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [decisions, setDecisions] = useState<Record<string, ImportDecision['action']>>({})
  const [publishMode, setPublishMode] = useState<'draft' | 'active'>('draft')
  const [stockTick, setStockTick] = useState(true)
  const [skipImages, setSkipImages] = useState(false)

  const catalog = useQuery({
    queryKey: ['sales-channel-import-catalog', storeId, page, search],
    queryFn: () => salesChannelsApi.importCatalog(storeId, {
      page, pageSize: 25, search: search || undefined,
    }),
  })
  const rows = catalog.data?.data ?? []
  const effective = useMemo(() => rows.map((p) => ({
    product: p,
    action: decisions[p.remoteId] ?? defaultImportAction(p),
  })), [rows, decisions])
  const actionable = effective.filter(({ action }) => action !== 'skip')

  const start = useMutation({
    mutationFn: () => salesChannelsApi.startImport(storeId, {
      decisions: effective.map(({ product, action }) => ({
        remoteId: product.remoteId,
        action,
        ...(action === 'link' && product.match?.productId
          ? { productId: product.match.productId } : {}),
      })),
      publishMode,
      categoryMode: 'with_categories',
      stockTick,
      skipImages,
      idempotencyKey: `import-${storeId}-${Date.now()}`,
    }),
    onSuccess: () => toast.success('Import started — track it in Sync Center'),
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Import failed')),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import products</CardTitle>
        <p className="text-sm text-muted-foreground">
          Review the remote catalog, choose create / link / skip per product,
          then start the import. Already linked products are skipped.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input type="search" autoComplete="off" placeholder="Search remote products…"
          value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        {catalog.isLoading ? <EcoMateLoader />
        : catalog.isError ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Could not load the remote catalog. Check the connection, then retry.
            </p>
            <Button size="sm" variant="outline" onClick={() => catalog.refetch()}>Retry</Button>
          </div>
        ) : !rows.length ? (
          <p className="text-center text-sm text-muted-foreground">No remote products found.</p>
        ) : effective.map(({ product: p, action }) => (
          <div key={p.remoteId} className="flex flex-wrap items-center gap-3 border-b pb-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{p.name}</p>
              <p className="text-xs text-muted-foreground">
                {p.sku ?? 'No SKU'}
                {p.regularPrice != null ? ` · ${p.regularPrice}` : ''}
                {p.stockQuantity != null ? ` · stock ${p.stockQuantity}` : ''}
                {p.alreadyLinked ? ` · already linked${p.linkedProductName ? ` to ${p.linkedProductName}` : ''}` : ''}
                {!p.alreadyLinked && p.match?.productName ? ` · matches ${p.match.productName}` : ''}
              </p>
            </div>
            <div className="flex gap-1" role="group" aria-label={`Import action for ${p.name}`}>
              {(['create', 'link', 'skip'] as const).map((value) => (
                <Button key={value} size="sm"
                  variant={action === value ? 'default' : 'outline'}
                  disabled={!canAct || (value === 'link' && !p.match?.productId)}
                  onClick={() => setDecisions((d) => ({ ...d, [p.remoteId]: value }))}>
                  {value === 'create' ? 'Create' : value === 'link' ? 'Link' : 'Skip'}
                </Button>
              ))}
            </div>
          </div>
        ))}

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <Checkbox checked={publishMode === 'active'}
              onCheckedChange={(v) => setPublishMode(v === true ? 'active' : 'draft')} />
            Publish imported products
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={stockTick}
              onCheckedChange={(v) => setStockTick(v === true)} />
            Bring stock levels
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={skipImages}
              onCheckedChange={(v) => setSkipImages(v === true)} />
            Skip images
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!canAct || !actionable.length || start.isPending}
            onClick={() => start.mutate()}>
            {start.isPending ? 'Starting…' : `Start import (${actionable.length})`}
          </Button>
          {!!catalog.data && catalog.data.meta.totalPages > 1 && (
            <>
              <span className="flex-1 text-sm text-muted-foreground">
                Page {page} of {catalog.data.meta.totalPages}
              </span>
              <Button size="sm" variant="outline" disabled={page <= 1}
                onClick={() => setPage(page - 1)}>Prev</Button>
              <Button size="sm" variant="outline"
                disabled={page >= catalog.data.meta.totalPages}
                onClick={() => setPage(page + 1)}>Next</Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
