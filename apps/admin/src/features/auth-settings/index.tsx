import { useState, useEffect, useCallback, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Copy, Check, Eye, EyeOff } from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { authSettingsApi, type AuthProviderResponse } from './api'
import { PageInfo } from '@/components/page-info'
import { LoginMethodsCard } from './login-methods-card'
import { ByoProvidersCard } from './byo-providers-card'
import { TwoFactorCard } from './two-factor-card'
import {
  getProviderRedirectUri,
  getProviderStatus,
  type SocialProviderId,
} from './redirect-uri'

const PROVIDERS = [
  { key: 'google', label: 'Google', icon: 'G' },
  { key: 'github', label: 'GitHub', icon: 'GH' },
  { key: 'facebook', label: 'Facebook', icon: 'FB' },
]

// Radius: unchanged — the multi-tenant radius reduction is NOT ported
// (Boss 2026-12-07). This page keeps the admin's existing radius
// language; only layout/clipping/function is fixed here.
export default function AuthSettingsPage() {
  const queryClient = useQueryClient()
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [visible, setVisible] = useState<Record<string, boolean>>({})
  const [copied, setCopied] = useState<Record<string, boolean>>({})
  // Secrets are hydrated from the server exactly once. Re-syncing on
  // every refetch (the old behaviour) overwrote in-progress typing in
  // another provider's field whenever a save invalidated the query.
  const hydratedRef = useRef(false)

  const { data: settings, isLoading, isError, refetch } = useQuery({
    queryKey: ['auth-settings'],
    queryFn: () => authSettingsApi.list().then((r) => r.data),
  })

  useEffect(() => {
    if (settings && !hydratedRef.current) {
      hydratedRef.current = true
      const map: Record<string, string> = {}
      for (const s of settings) {
        map[`clientId:${s.providerName}`] = s.clientId
        map[`clientSecret:${s.providerName}`] = s.clientSecret
      }
      setSecrets(map)
    }
  }, [settings])

  const upsertMutation = useMutation({
    mutationFn: ({ provider, data }: { provider: string; data: { isEnabled?: boolean; clientId?: string; clientSecret?: string } }) =>
      authSettingsApi.upsert(provider, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth-settings'] })
    },
    onError: () => toast.error('Failed to save settings'),
  })

  // Which provider (if any) has a save in flight, for its card spinner.
  const savingProvider = upsertMutation.isPending
    ? upsertMutation.variables?.provider
    : undefined

  const getSetting = (provider: string) =>
    settings?.find((s: AuthProviderResponse) => s.providerName === provider)

  const handleToggle = useCallback(
    (provider: string, checked: boolean) => {
      upsertMutation.mutate({ provider, data: { isEnabled: checked } })
    },
    [upsertMutation],
  )

  const handleBlur = useCallback(
    (provider: string, field: 'clientId' | 'clientSecret') => {
      const value = secrets[`${field}:${provider}`]
      if (value === undefined) return
      // Skip the save when nothing changed (the old code PUT on every
      // blur, including a focus-and-leave with no edit).
      const serverValue =
        settings?.find((s) => s.providerName === provider)?.[field] ?? ''
      if (value === serverValue) return
      upsertMutation.mutate({ provider, data: { [field]: value } })
    },
    [secrets, settings, upsertMutation],
  )

  const handleCopy = (provider: SocialProviderId) => {
    navigator.clipboard
      ?.writeText(getProviderRedirectUri(provider))
      .catch(() => {})
    setCopied((prev) => ({ ...prev, [provider]: true }))
    setTimeout(
      () => setCopied((prev) => ({ ...prev, [provider]: false })),
      2000,
    )
  }

  return (
    // The settings shell's Outlet wrapper is a ROW flex container, so this
    // page's <Header> and <Main> used to sit side by side: the fixed header
    // (w-[inherit] = full content width) pushed <Main> almost entirely
    // off-screen and squeezed the provider cards to ~100px wide. One column
    // wrapper restores header-on-top / content-below; no other settings
    // page changes (none of them renders its own Header + Main here).
    <div className='flex min-w-0 flex-1 flex-col'>
      <Header fixed>
        <GlobalSearchBar className='me-auto' />
        <ThemeSwitch />
        <ProfileDropdown />
      </Header>

      <Main className='flex flex-1 flex-col gap-4 sm:gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <div className='flex items-center gap-1.5'>
            <h2 className='text-2xl font-bold tracking-tight'>Auth & Integrations</h2>
            </div>
        </div>

        {isError && (
          <div className='flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-4 py-3'>
            <p className='text-sm text-muted-foreground'>
              Social provider settings could not be loaded. The server may
              still be updating — existing configuration is unchanged.
            </p>
            <Button variant='outline' size='sm' onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className='flex justify-center py-16'>
            <EcoMateLoader size="md" className='text-muted-foreground' />
          </div>
        ) : (
          <>
          {/* Phase 3: login methods + BYO SMTP/SMS + own-account TOTP.
              Social OAuth provider cards below are unchanged. */}
          <div className='grid gap-4 sm:gap-6 lg:grid-cols-2'>
            <LoginMethodsCard />
            <TwoFactorCard />
            <ByoProvidersCard />
          </div>
          <div className='grid gap-4 sm:gap-6 lg:grid-cols-2'>
            {PROVIDERS.map(({ key, label }) => {
              const s = getSetting(key)
              // Saved state (what Better Auth reads): enabled / disabled /
              // enabled-but-incomplete. An enabled provider with missing
              // credentials cannot sign anyone in.
              const status = getProviderStatus(
                s?.isEnabled ?? false,
                s?.clientId,
                s?.clientSecret,
              )
              const redirectUri = getProviderRedirectUri(
                key as SocialProviderId,
              )
              return (
                <Card key={key}>
                  <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-4'>
                    <div className='min-w-0'>
                      <CardTitle className='flex flex-wrap items-center gap-2 text-lg'>
                        <span className='shrink-0'>{label}</span>
                        {status === 'missing-credentials' && (
                          <span className='inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-amber-50 dark:bg-amber-950 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-600/20'>
                            Missing credentials
                          </span>
                        )}
                        {status === 'enabled' && (
                          <span className='inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-green-50 dark:bg-green-950 px-2 py-0.5 text-xs font-medium text-green-700 dark:text-green-300 ring-1 ring-inset ring-green-600/20'>
                            Enabled
                          </span>
                        )}
                        {status === 'disabled' && (
                          <span className='inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-border'>
                            Disabled
                          </span>
                        )}
                      </CardTitle>
                      <CardDescription>Enable sign-in with {label}</CardDescription>
                    </div>
                    <div className='flex shrink-0 items-center gap-2'>
                      {savingProvider === key && (
                        <EcoMateLoader size="sm" className='text-muted-foreground' aria-hidden />
                      )}
                      <Switch
                        checked={s?.isEnabled ?? false}
                        onCheckedChange={(checked) => handleToggle(key, checked)}
                        aria-label={`Enable ${label} sign-in`}
                      />
                    </div>
                  </CardHeader>
                  <CardContent className='space-y-4'>
                    <div className='space-y-2'>
                      <Label>Redirect URI</Label>
                      <div className='flex gap-2'>
                        <Input readOnly value={redirectUri} className='min-w-0 font-mono text-xs' />
                        <Button variant='outline' size='icon' onClick={() => handleCopy(key as SocialProviderId)} className='shrink-0' aria-label={`Copy ${label} redirect URI`}>
                          {copied[key] ? <Check className='h-4 w-4' /> : <Copy className='h-4 w-4' />}
                        </Button>
                      </div>
                      <p className='text-xs text-muted-foreground'>
                        Register this exact URI in the {label} OAuth client.
                      </p>
                    </div>
                    <div className='space-y-2'>
                      <Label htmlFor={`clientId-${key}`}>Client ID</Label>
                      <Input
                        id={`clientId-${key}`}
                        value={secrets[`clientId:${key}`] ?? ''}
                        onChange={(e) => setSecrets((prev) => ({ ...prev, [`clientId:${key}`]: e.target.value }))}
                        onBlur={() => handleBlur(key, 'clientId')}
                        placeholder='Enter Client ID'
                        className='min-w-0'
                      />
                    </div>
                    <div className='space-y-2'>
                      <Label htmlFor={`clientSecret-${key}`}>Client Secret</Label>
                      <div className='flex gap-2'>
                        <Input
                          id={`clientSecret-${key}`}
                          type={visible[`clientSecret:${key}`] ? 'text' : 'password'}
                          value={secrets[`clientSecret:${key}`] ?? ''}
                          onChange={(e) => setSecrets((prev) => ({ ...prev, [`clientSecret:${key}`]: e.target.value }))}
                          onBlur={() => handleBlur(key, 'clientSecret')}
                          placeholder='Enter Client Secret'
                          className='min-w-0 font-mono'
                        />
                        <Button
                          variant='outline'
                          size='icon'
                          onClick={() => setVisible((prev) => ({ ...prev, [`clientSecret:${key}`]: !prev[`clientSecret:${key}`] }))}
                          className='shrink-0'
                          aria-label={`${visible[`clientSecret:${key}`] ? 'Hide' : 'Show'} ${label} client secret`}
                        >
                          {visible[`clientSecret:${key}`] ? <EyeOff className='h-4 w-4' /> : <Eye className='h-4 w-4' />}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
          </>
        )}
      </Main>
    </div>
  )
}

