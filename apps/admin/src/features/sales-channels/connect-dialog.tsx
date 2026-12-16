import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Eye, EyeOff, Lock } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { useSalesChannelsAccess } from './access'
import {
  DEFAULT_SYNC_SCOPE, PROVIDERS, apiErrorMessage, buildCredentials,
  isValidStoreDomain, salesChannelsApi,
  type ExternalKind, type SyncScope, type TestConnectionResponse,
} from './api'

/**
 * Connect wizard: Details → Verify → Sync (MT P9 steps, ST look).
 * BYO only (Boss Q-C6): the client pastes credentials from their OWN
 * Shopify app / WooCommerce store / bridge — no EcoMate central app.
 * One-click OAuth shows only when the backend reports it configured
 * (GET /stores/oauth/capabilities); otherwise it stays hidden and the
 * credential form is the path. Secrets are masked, write-only, and
 * cleared on close; they are never prefilled from any read.
 */
const STEPS = ['Details', 'Verify', 'Sync'] as const

const COPY: Record<ExternalKind, {
  domainLabel: string; domainPlaceholder: string; domainInvalid: string
  keyLabel: string; keyPlaceholder: string; keyHelp: string
  secretLabel: string; secretPlaceholder: string; secretHelp: string
}> = {
  SHOPIFY: {
    domainLabel: 'Shop domain',
    domainInvalid: 'Enter a valid shop domain',
    domainPlaceholder: 'my-shop.myshopify.com',
    keyLabel: 'Client ID',
    keyPlaceholder: 'Paste client ID',
    keyHelp: 'In Shopify Dev Dashboard, open your app (same organization as the store), then Settings — copy the Client ID.',
    secretLabel: 'Client Secret',
    secretPlaceholder: 'Paste client secret',
    secretHelp: 'Same app Settings page in Shopify Dev Dashboard — copy the Client Secret. Webhooks are verified with it.',
  },
  WOOCOMMERCE: {
    domainLabel: 'Store URL',
    domainInvalid: 'Enter a valid store URL',
    domainPlaceholder: 'https://shop.example.com',
    keyLabel: 'Consumer key',
    keyPlaceholder: 'ck_…',
    keyHelp: 'In WordPress admin go to WooCommerce → Settings → Advanced → REST API → Add key (Read/Write). Copy the Consumer key shown once.',
    secretLabel: 'Consumer secret',
    secretPlaceholder: 'cs_…',
    secretHelp: 'Shown together with the Consumer key when you create the REST API key. If you lost it, create a new key.',
  },
  CUSTOM: {
    domainLabel: 'Bridge endpoint URL',
    domainInvalid: 'Enter a valid bridge endpoint URL',
    domainPlaceholder: 'https://store.example.com',
    keyLabel: 'Bridge key',
    keyPlaceholder: 'Paste bridge key',
    keyHelp: 'Copy it from your store bridge manifest / EcoMate connection page.',
    secretLabel: 'Webhook secret',
    secretPlaceholder: 'Shared HMAC secret',
    secretHelp: 'Required — order webhooks are rejected without it. Copy it from your store EcoMate connection page.',
  },
}

export function ConnectStoreDialog({
  open, onOpenChange,
}: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { locked } = useSalesChannelsAccess()
  const [kind, setKind] = useState<ExternalKind>('SHOPIFY')
  const [name, setName] = useState('')
  const [domain, setDomain] = useState('')
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [savedCreds, setSavedCreds] = useState<string | null>(null)
  const [probe, setProbe] = useState<TestConnectionResponse | null>(null)
  const [scope, setScope] = useState<SyncScope>({ ...DEFAULT_SYNC_SCOPE })

  const { data: oauthCaps } = useQuery({
    queryKey: ['stores-oauth-capabilities'],
    queryFn: salesChannelsApi.oauthCapabilities,
    enabled: open,
    staleTime: 60_000,
  })
  const oneClick = kind === 'SHOPIFY' ? oauthCaps?.shopify === true
    : kind === 'WOOCOMMERCE' ? oauthCaps?.woocommerce === true : false

  // Keep selection on a licensed provider (Shopify-only licence must
  // not default to a locked provider).
  useEffect(() => {
    const current = PROVIDERS.find((p) => p.kind === kind)
    if (current && locked(current.feature)) {
      const first = PROVIDERS.find((p) => !locked(p.feature))
      if (first) setKind(first.kind)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  const reset = () => {
    setName(''); setDomain(''); setKey(''); setSecret(''); setShowSecret(false)
    setCreatedId(null); setSavedCreds(null); setProbe(null)
    setScope({ ...DEFAULT_SYNC_SCOPE })
  }
  const close = (v: boolean) => { if (!v) reset(); onOpenChange(v) }

  const copy = COPY[kind]
  const domainValid = isValidStoreDomain(kind, domain)
  const canCreate = !!name.trim() && domainValid && !!key.trim() && !!secret.trim()
  const step = probe?.authenticated ? 2 : createdId ? 1 : 0
  const creds = () => buildCredentials(kind, domain, key, secret)
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['sales-channel-stores'] })

  const create = useMutation({
    mutationFn: () => salesChannelsApi.create({
      kind, name: name.trim(), domain: domain.trim(), credentials: creds(),
    }),
    onSuccess: (store) => {
      setCreatedId(store.id)
      setSavedCreds(JSON.stringify(creds()))
      invalidate()
      toast.success('Store registered — run Test Connection to verify')
    },
    onError: (e: unknown) => {
      const data = (e as { response?: { status?: number; data?: { storeId?: string; storeName?: string } } })?.response
      if (data?.status === 409 && data.data?.storeId) {
        toast.error('Already registered — reconnect to the existing store instead', {
          description: data.data.storeName,
        })
      } else {
        toast.error(apiErrorMessage(e, 'Connect failed'))
      }
    },
  })

  const test = useMutation({
    // Test stored credentials (a successful probe flips CONNECTED);
    // persist corrected form values first when they changed.
    mutationFn: async () => {
      if (JSON.stringify(creds()) !== savedCreds) {
        await salesChannelsApi.rotateCredentials(createdId!, creds())
        setSavedCreds(JSON.stringify(creds()))
      }
      return salesChannelsApi.testConnection(createdId!)
    },
    onSuccess: (result) => {
      setProbe(result)
      if (result.authenticated) toast.success('Connection verified')
      else toast.warning('Reachable but not authenticated — check credentials')
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Test connection failed')),
  })

  const complete = useMutation({
    mutationFn: async () => {
      // Token trap (MT): probe uses current form values and never
      // writes — persist corrected credentials before completing.
      if (JSON.stringify(creds()) !== savedCreds) {
        await salesChannelsApi.rotateCredentials(createdId!, creds())
        setSavedCreds(JSON.stringify(creds()))
      }
      await salesChannelsApi.update(createdId!, {
        syncScope: scope, initialSyncPolicy: 'adopt_existing',
      })
      // Register provider webhooks; failure is surfaced, not fatal —
      // pull/reconcile still syncs and ensure can be re-run.
      try {
        await salesChannelsApi.ensureWebhooks(createdId!)
      } catch {
        toast.warning('Webhooks could not be registered — order pull sync still works; re-run from store settings')
      }
    },
    onSuccess: () => {
      invalidate()
      toast.success('Sync configuration saved — store setup complete')
      const id = createdId!
      close(false)
      navigate({ to: '/op/sales-channels/stores/$id', params: { id } })
    },
    onError: (e: unknown) => toast.error(apiErrorMessage(e, 'Saving sync configuration failed')),
  })

  const startOneClick = useMutation({
    mutationFn: () => salesChannelsApi.oauthAuthorize(
      kind === 'SHOPIFY' ? 'shopify' : 'woocommerce',
      { shop: domain.trim(), storeUrl: domain.trim(), name: name.trim() },
    ),
    onSuccess: ({ authorizeUrl }) => {
      if (authorizeUrl) window.open(authorizeUrl, '_self')
      else toast.error('Could not start one-click connect')
    },
    onError: (e: unknown) =>
      toast.error(apiErrorMessage(e, 'One-click connect failed — use manual connect below')),
  })

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Connect a store</DialogTitle></DialogHeader>
        <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Connect steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i === step ? 'font-semibold' : 'text-muted-foreground'}>
              {i + 1}. {label}{i < STEPS.length - 1 ? ' →' : ''}
            </li>
          ))}
        </ol>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Provider</Label>
            <div className="flex flex-wrap gap-2">
              {PROVIDERS.map((p) => {
                const isLocked = locked(p.feature)
                return (
                  <Button key={p.kind} type="button" size="sm"
                    variant={kind === p.kind ? 'default' : 'outline'}
                    disabled={isLocked || !!createdId}
                    onClick={() => setKind(p.kind)}>
                    {isLocked && <Lock className="h-3.5 w-3.5" />}
                    {p.label}{isLocked ? ' — Locked' : ''}
                  </Button>
                )
              })}
            </div>
            {PROVIDERS.some((p) => locked(p.feature)) && (
              <p className="text-xs text-muted-foreground">
                Locked providers are not in your licence — upgrade to connect them.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="sc-store-name">Store name *</Label>
            <Input id="sc-store-name" autoComplete="off" value={name}
              onChange={(e) => setName(e.target.value)} placeholder="Dhaka flagship store" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sc-store-domain">{copy.domainLabel} *</Label>
            <Input id="sc-store-domain" autoComplete="off" autoCapitalize="none"
              spellCheck={false} inputMode="url" aria-invalid={!!domain && !domainValid}
              value={domain} onChange={(e) => setDomain(e.target.value)}
              placeholder={copy.domainPlaceholder} />
            {!!domain && !domainValid && (
              <p className="text-xs text-destructive">{copy.domainInvalid}</p>
            )}
          </div>

          {oneClick && !createdId && (
            <div className="space-y-2 rounded-lg border p-3">
              <Button type="button" className="w-full"
                disabled={!name.trim() || !domainValid || startOneClick.isPending}
                onClick={() => startOneClick.mutate()}>
                {kind === 'SHOPIFY' ? 'Connect with Shopify' : 'Connect with WooCommerce'}
              </Button>
              <p className="text-xs text-muted-foreground">
                {kind === 'SHOPIFY'
                  ? 'Approve on Shopify — no keys to copy.'
                  : 'Approve on WooCommerce — no keys to copy.'}{' '}
                <span>Or connect manually with your own credentials below.</span>
              </p>
            </div>
          )}

          <div className="space-y-3 rounded-lg border p-3">
            <div className="space-y-2">
              <Label htmlFor="sc-store-key">{copy.keyLabel} *</Label>
              <Input id="sc-store-key" autoComplete="off" autoCapitalize="none"
                spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)}
                placeholder={copy.keyPlaceholder} />
              <p className="text-xs text-muted-foreground">{copy.keyHelp}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sc-store-secret">{copy.secretLabel} *</Label>
              <div className="flex gap-2">
                <Input id="sc-store-secret" type={showSecret ? 'text' : 'password'}
                  autoComplete="new-password" autoCapitalize="none" spellCheck={false}
                  value={secret} onChange={(e) => setSecret(e.target.value)}
                  placeholder={copy.secretPlaceholder} />
                <Button type="button" variant="outline" size="icon"
                  aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                  onClick={() => setShowSecret((v) => !v)}>
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{copy.secretHelp}</p>
            </div>
            <p className="text-xs text-muted-foreground">
              Credentials are encrypted at rest and write-only — they are never shown again.
            </p>
          </div>

          {probe && (
            <div className="space-y-1 rounded-lg border p-3 text-sm">
              <p>{probe.reachable ? 'Store reachable' : 'Store not reachable'}</p>
              <p>{probe.authenticated ? 'Authenticated' : 'Not authenticated'}</p>
              <p>{probe.permissionsOk ? 'Permissions OK' : 'Permissions missing — check key access'}</p>
              {probe.webhooksOk === false && (
                <p className="text-muted-foreground">
                  Webhook list failed — webhook creation may fail; check the app Admin API scopes.
                </p>
              )}
              {probe.existingStoreConflict && (
                <p className="text-destructive">
                  Already registered as “{probe.existingStoreConflict.storeName}” — reconnect to the existing store instead.
                </p>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Sync configuration</p>
              {([
                ['products', 'Sync products'],
                ['orders', 'Sync orders'],
                ['stock', 'Sync stock'],
              ] as Array<[keyof SyncScope, string]>).map(([field, label]) => (
                <label key={field} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={scope[field]}
                    onCheckedChange={(v) => setScope((s) => ({ ...s, [field]: v === true }))} />
                  {label}
                </label>
              ))}
              <p className="text-xs text-muted-foreground">
                Existing products are adopted on first sync — nothing is duplicated by SKU.
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
          {!createdId ? (
            <Button type="button" disabled={!canCreate || create.isPending}
              onClick={() => create.mutate()}>
              {create.isPending ? 'Connecting…' : 'Create store'}
            </Button>
          ) : step < 2 ? (
            <Button type="button" disabled={!key.trim() || !secret.trim() || test.isPending}
              onClick={() => test.mutate()}>
              {test.isPending ? 'Testing…' : 'Test Connection'}
            </Button>
          ) : (
            <Button type="button" disabled={complete.isPending}
              onClick={() => complete.mutate()}>
              {complete.isPending ? 'Saving…' : 'Save & Complete'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
