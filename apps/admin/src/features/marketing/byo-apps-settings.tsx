import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Copy, KeyRound, Lock } from 'lucide-react'

import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useLicenseStore } from '@/stores/license-store'
import {
  apiErrorMessage,
  attributionFeatureFor,
  marketingApi,
  oauthPlatformLabel,
  type MarketingOAuthAppsUpdate,
  type OAuthPlatformSlug,
} from './api'

/**
 * "Your ad apps" — BYO credentials (Boss Q-C3). The client registers
 * their OWN Meta / Google Ads / TikTok app and pastes its credentials
 * here; there is no EcoMate central app or relay. Secrets are
 * write-only: the API returns has* booleans, blank on save keeps the
 * stored secret. Each platform is independently enabled/configured —
 * its Connect button appears only when configured here AND included
 * in the licence (locked + upgrade note otherwise).
 */
export function ByoAppsSettings({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient()
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const licenseLoaded = useLicenseStore((s) => s.loaded)
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['marketing-oauth-apps'],
    queryFn: () => marketingApi.oauthApps.get().then((r) => r.data),
    enabled: canManage,
  })

  const [form, setForm] = useState({
    fbEnabled: false, fbAppId: '', fbAppSecret: '', fbConfigId: '', fbGraphVersion: '',
    ggEnabled: false, ggClientId: '', ggClientSecret: '', ggDeveloperToken: '',
    ggLoginCustomerId: '', ggApiVersion: '',
    ttEnabled: false, ttAppId: '', ttSecret: '', ttAuthUrl: '',
  })
  useEffect(() => {
    if (!data) return
    setForm({
      fbEnabled: data.facebook.enabled,
      fbAppId: data.facebook.appId ?? '',
      fbAppSecret: '',
      fbConfigId: data.facebook.configId ?? '',
      fbGraphVersion: data.facebook.graphVersion ?? '',
      ggEnabled: data.google_ads.enabled,
      ggClientId: data.google_ads.clientId ?? '',
      ggClientSecret: '',
      ggDeveloperToken: '',
      ggLoginCustomerId: data.google_ads.loginCustomerId ?? '',
      ggApiVersion: data.google_ads.apiVersion ?? '',
      ttEnabled: data.tiktok.enabled,
      ttAppId: data.tiktok.appId ?? '',
      ttSecret: '',
      ttAuthUrl: data.tiktok.authUrl ?? '',
    })
  }, [data])

  const save = useMutation({
    mutationFn: (payload: MarketingOAuthAppsUpdate) =>
      marketingApi.oauthApps.update(payload).then((r) => r.data),
    onSuccess: () => {
      toast.success('Ad app settings saved')
      queryClient.invalidateQueries({ queryKey: ['marketing-oauth-apps'] })
      queryClient.invalidateQueries({ queryKey: ['marketing-platforms'] })
    },
    onError: (e: unknown) =>
      toast.error(apiErrorMessage(e, 'Could not save ad app settings')),
  })

  if (!canManage) return null

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const locked = (slug: OAuthPlatformSlug) => {
    const feature = attributionFeatureFor(slug)
    return Boolean(feature && licenseLoaded && !hasFeature(feature))
  }
  const copy = (value: string) => {
    navigator.clipboard?.writeText(value).then(
      () => toast.success('Copied'),
      () => toast.error('Copy failed — select and copy manually'),
    )
  }

  const onSave = () =>
    save.mutate({
      facebook: {
        enabled: form.fbEnabled,
        appId: form.fbAppId || null,
        appSecret: form.fbAppSecret || undefined,
        configId: form.fbConfigId || null,
        graphVersion: form.fbGraphVersion || null,
      },
      google_ads: {
        enabled: form.ggEnabled,
        clientId: form.ggClientId || null,
        clientSecret: form.ggClientSecret || undefined,
        developerToken: form.ggDeveloperToken || undefined,
        loginCustomerId: form.ggLoginCustomerId || null,
        apiVersion: form.ggApiVersion || null,
      },
      tiktok: {
        enabled: form.ttEnabled,
        appId: form.ttAppId || null,
        secret: form.ttSecret || undefined,
        authUrl: form.ttAuthUrl || null,
      },
    })

  const secretPlaceholder = (has: boolean | undefined) =>
    has ? 'Saved — leave blank to keep' : 'Paste secret'

  const uriRow = (label: string, value: string | null | undefined) => (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate font-mono text-xs">{value ?? 'Set PUBLIC_API_BASE_URL / CLIENT_DOMAIN on the server to show this URI'}</p>
      </div>
      {value && (
        <Button type="button" variant="outline" size="sm" onClick={() => copy(value)}>
          <Copy className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  )

  const providerHeader = (slug: OAuthPlatformSlug, enabled: boolean, onEnabled: (v: boolean) => void, configured: boolean | undefined) => (
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="text-sm font-semibold">{oauthPlatformLabel(slug)}</h3>
      <span className="text-xs text-muted-foreground">
        {configured ? 'Configured' : 'Not configured'}
      </span>
      {locked(slug) && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" /> Not in your licence — upgrade to connect
        </span>
      )}
      <label className="ml-auto flex items-center gap-2 text-sm">
        <Checkbox checked={enabled} onCheckedChange={(v) => onEnabled(v === true)} />
        Enabled
      </label>
    </div>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" /> Your ad apps
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Connect with your own Meta, Google Ads and TikTok apps. Create the app in
          your provider account, add the redirect URI below to it, then paste its
          credentials here. Secrets are encrypted and never shown again.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <EcoMateLoader />
        ) : isError ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Could not load ad app settings.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            <section className="space-y-3">
              {providerHeader('facebook', form.fbEnabled, (v) => set({ fbEnabled: v }), data?.facebook.configured)}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="byo-fb-app-id">Meta App ID</Label>
                  <Input id="byo-fb-app-id" value={form.fbAppId} onChange={(e) => set({ fbAppId: e.target.value })} autoComplete="off" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-fb-app-secret">Meta App Secret</Label>
                  <Input id="byo-fb-app-secret" type="password" value={form.fbAppSecret} onChange={(e) => set({ fbAppSecret: e.target.value })} placeholder={secretPlaceholder(data?.facebook.hasAppSecret)} autoComplete="new-password" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-fb-config-id">Login configuration ID (optional)</Label>
                  <Input id="byo-fb-config-id" value={form.fbConfigId} onChange={(e) => set({ fbConfigId: e.target.value })} autoComplete="off" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-fb-graph-version">Graph version (optional)</Label>
                  <Input id="byo-fb-graph-version" value={form.fbGraphVersion} onChange={(e) => set({ fbGraphVersion: e.target.value })} placeholder="v23.0" autoComplete="off" />
                </div>
              </div>
              {uriRow('Redirect URI for your Meta app', data?.redirectUris.facebook)}
              {uriRow('Webhook URL for your Meta app', data?.webhookUrl)}
              {uriRow('Webhook verify token', data?.facebook.webhookVerifyToken)}
            </section>

            <section className="space-y-3">
              {providerHeader('google_ads', form.ggEnabled, (v) => set({ ggEnabled: v }), data?.google_ads.configured)}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="byo-gg-client-id">Google OAuth Client ID</Label>
                  <Input id="byo-gg-client-id" value={form.ggClientId} onChange={(e) => set({ ggClientId: e.target.value })} autoComplete="off" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-gg-client-secret">Google OAuth Client Secret</Label>
                  <Input id="byo-gg-client-secret" type="password" value={form.ggClientSecret} onChange={(e) => set({ ggClientSecret: e.target.value })} placeholder={secretPlaceholder(data?.google_ads.hasClientSecret)} autoComplete="new-password" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-gg-developer-token">Developer token</Label>
                  <Input id="byo-gg-developer-token" type="password" value={form.ggDeveloperToken} onChange={(e) => set({ ggDeveloperToken: e.target.value })} placeholder={secretPlaceholder(data?.google_ads.hasDeveloperToken)} autoComplete="new-password" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-gg-login-customer">Manager (MCC) customer ID (optional)</Label>
                  <Input id="byo-gg-login-customer" value={form.ggLoginCustomerId} onChange={(e) => set({ ggLoginCustomerId: e.target.value })} autoComplete="off" />
                </div>
              </div>
              {uriRow('Redirect URI for your Google OAuth client', data?.redirectUris.google_ads)}
            </section>

            <section className="space-y-3">
              {providerHeader('tiktok', form.ttEnabled, (v) => set({ ttEnabled: v }), data?.tiktok.configured)}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="byo-tt-app-id">TikTok App ID</Label>
                  <Input id="byo-tt-app-id" value={form.ttAppId} onChange={(e) => set({ ttAppId: e.target.value })} autoComplete="off" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="byo-tt-secret">TikTok App Secret</Label>
                  <Input id="byo-tt-secret" type="password" value={form.ttSecret} onChange={(e) => set({ ttSecret: e.target.value })} placeholder={secretPlaceholder(data?.tiktok.hasSecret)} autoComplete="new-password" />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="byo-tt-auth-url">Authorization URL from TikTok My Apps (optional)</Label>
                  <Input id="byo-tt-auth-url" value={form.ttAuthUrl} onChange={(e) => set({ ttAuthUrl: e.target.value })} autoComplete="off" />
                </div>
              </div>
              {uriRow('Redirect URI for your TikTok app', data?.redirectUris.tiktok)}
            </section>

            <Button type="button" onClick={onSave} disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save ad app settings'}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
