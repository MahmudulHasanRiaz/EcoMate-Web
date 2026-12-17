import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { apiClient } from '@/lib/api-client'
import { useLicenseStore } from '@/stores/license-store'
import { toast } from 'sonner'
import { RefreshCw, Key, ShieldCheck, Calendar, Globe, Award, HelpCircle, ArrowUpCircle, DollarSign, ListChecks } from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { UpgradeDialog } from './components/UpgradeDialog'
import { FeatureComparison } from './components/FeatureComparison'
import { PageInfo } from '@/components/page-info'
import { Checkbox } from '@/components/ui/checkbox'
import * as shared from '@ecomate/shared-types'

interface LicenseStatusResponse {
  active: boolean
  /** active | trial | grace | read-only | demo | expired | offline | … */
  state: string
  message: string
  code: string | null
  /** Effective open features (explicit + alias + grandfathered), '*' = all. */
  features?: string[]
  demoMode?: boolean
  demo?: boolean
  dashboardUrl?: string | null
  license: {
    valid: boolean
    plan?: { id: string; name: string; planType: string; price: number }
    features?: string[]
    limits?: Record<string, number>
    domains?: string[]
    expiry?: string
    lastCheckIn?: string
  } | null
}

const STATE_LABELS: Record<string, string> = {
  active: 'Active',
  trial: 'Trial',
  grace: 'Grace period',
  'read-only': 'Read-only',
  readonly: 'Read-only',
  read_only: 'Read-only',
  demo: 'Demo',
  expired: 'Expired',
  offline: 'Offline',
  uninitialized: 'Not activated',
  invalid: 'Invalid',
}

const STATE_NOTES: Record<string, string> = {
  trial: 'You are on a trial licence. Features below are the trial set.',
  grace: 'Your licence has expired and is in its grace period. Renew to avoid read-only mode.',
  'read-only': 'Your licence has expired. The admin is read-only until you renew; your storefront keeps running.',
  readonly: 'Your licence has expired. The admin is read-only until you renew; your storefront keeps running.',
  demo: 'Demo mode: provision a feature set below to preview any plan.',
}

type DemoPreset = 'all' | 'none' | 'custom'

export function LicenseSettings() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [showComparison, setShowComparison] = useState(false)
  const [demoPreset, setDemoPreset] = useState<DemoPreset>('all')
  const [demoCustom, setDemoCustom] = useState<string[]>([])

  const { data, isLoading, refetch } = useQuery<LicenseStatusResponse>({
    queryKey: ['license-status'],
    queryFn: () => apiClient.get('/license/status').then(r => r.data),
    staleTime: 30_000,
  })

  // After any licence change the cached feature set AND every cached
  // feature page's data must be purged automatically — otherwise a
  // removed feature stays usable from stale React Query cache / mounted
  // shells until a manual reload. setFeatures overwrites the persisted
  // feature cache (and fires the cross-tab storage event); clear()
  // drops all query data, then license-status refetches fresh.
  const purgeFeatureCache = (features: string[]) => {
    useLicenseStore.getState().setFeatures(features)
    queryClient.clear()
    refetch()
  }

  const syncMutation = useMutation({
    mutationFn: () => apiClient.post('/license/sync').then(r => r.data),
    onSuccess: (res) => {
      if (res.success && res.validated === false) {
        // Sync never reached StackMate (local demo preset row): surface
        // an error, never a success toast — StackMate last-seen/entitle-
        // ments are unchanged until the real key is re-activated.
        toast.error(
          res.message ||
            'Sync did not reach StackMate — this installation is on a local demo licence preset. Re-activate the real licence key to sync with StackMate.',
        )
        const features: string[] = res.features ?? res.license?.features ?? []
        purgeFeatureCache(features)
      } else if (res.success) {
        toast.success('License synced and revalidated successfully!')
        const features: string[] = res.features ?? res.license?.features ?? []
        purgeFeatureCache(features)
      } else {
        toast.error(`Revalidation failed (${res.error || 'unknown'}): ${res.message || 'Please check your license key.'}`)
      }
    },
    onError: (err: any) => {
      toast.error(`Error syncing license: ${err.response?.data?.message || err.message || 'Server unreachable'}`)
    },
  })

  const demoMutation = useMutation({
    mutationFn: () =>
      apiClient
        .post('/license/demo-provision', {
          preset: demoPreset,
          features:
            demoPreset === 'all'
              ? [...shared.FEATURE_KEYS]
              : demoPreset === 'custom'
                ? demoCustom
                : [],
        })
        .then(r => r.data),
    onSuccess: (res) => {
      const features: string[] | undefined = res.features ?? res.license?.features
      toast.success('Demo licence provisioned.')
      if (features) purgeFeatureCache(features)
      else {
        queryClient.invalidateQueries({ queryKey: ['license-status'] })
        refetch()
      }
    },
    onError: (err: any) => {
      toast.error(`Demo provisioning failed: ${err.response?.data?.message || err.message || 'Server unreachable'}`)
    },
  })

  if (isLoading) {
    return (
      <div className='flex items-center justify-center min-h-[200px]'>
        <EcoMateLoader size="md" className='text-primary' />
      </div>
    )
  }

  const license = data?.license
  const isActive = data?.active ?? false
  // Effective features from status (alias/grandfather-resolved), never
  // the raw licence list.
  const features = data?.features ?? []
  const allOpen = features.includes('*')
  const featureCount = allOpen
    ? shared.FEATURE_KEYS.length
    : features.filter((f) => shared.FEATURE_KEYS.includes(f)).length
  // Real licence wins: demoMode env alone must not relabel an active
  // StackMate licence as Demo or offer presets that would overwrite it.
  const hasRealLicence = Boolean(license) && !data?.demo && (data?.state || '').toLowerCase() !== 'demo'
  const stateKey = (data?.state || (data?.demoMode ? 'demo' : '')).toLowerCase()
  const stateLabel = STATE_LABELS[stateKey] ?? (isActive ? 'Active' : data?.state || 'Inactive')
  const stateNote = STATE_NOTES[stateKey]

  return (
    <div className='space-y-6 w-full max-w-4xl'>
      <div className='flex items-center gap-1.5'>
        <h2 className='text-2xl font-bold tracking-tight'>License Settings</h2>
        </div>
      <Separator />

      <div className='grid gap-6 md:grid-cols-3'>
        {/* Status Card */}
        <Card className='md:col-span-2'>
          <CardHeader>
            <div className='flex items-center justify-between'>
              <CardTitle className='flex items-center gap-2'>
                <ShieldCheck className={isActive ? 'text-green-500' : 'text-red-500'} />
                License Information
              </CardTitle>
              <Badge
                variant={stateKey === 'active' ? 'default' : stateKey === 'trial' || stateKey === 'demo' ? 'secondary' : 'destructive'}
                className={stateKey === 'active' ? 'bg-green-500 hover:bg-green-600' : ''}
              >
                {stateLabel}
              </Badge>
            </div>
            <CardDescription>
              Details about your active EcoMate software plan and activation.
            </CardDescription>
            {stateNote && (
              <p className='text-sm text-amber-600 dark:text-amber-400'>{stateNote}</p>
            )}
          </CardHeader>
          <CardContent className='space-y-4'>
            {license ? (
              <div className='grid gap-4 sm:grid-cols-2 text-sm'>
                <div className='flex items-center gap-3 p-3 bg-muted/50 rounded-lg'>
                  <Award className='text-primary h-5 w-5 shrink-0' />
                  <div>
                    <p className='text-xs text-muted-foreground'>Current Plan</p>
                    <p className='font-medium text-foreground'>{license.plan?.name || 'Standard'}</p>
                  </div>
                </div>

                <div className='flex items-center gap-3 p-3 bg-muted/50 rounded-lg'>
                  <Calendar className='text-primary h-5 w-5 shrink-0' />
                  <div>
                    <p className='text-xs text-muted-foreground'>Expiration Date</p>
                    <p className='font-medium text-foreground'>
                      {license.expiry ? new Date(license.expiry).toLocaleDateString() : 'Never'}
                    </p>
                  </div>
                </div>

                <div className='flex items-center gap-3 p-3 bg-muted/50 rounded-lg'>
                  <DollarSign className='text-primary h-5 w-5 shrink-0' />
                  <div>
                    <p className='text-xs text-muted-foreground'>Price</p>
                    <p className='font-medium text-foreground'>
                      {license.plan?.price != null
                        ? `$${license.plan.price}/${license.plan.planType === 'monthly' ? 'mo' : 'yr'}`
                        : '—'}
                    </p>
                  </div>
                </div>

                <div className='flex items-center gap-3 p-3 bg-muted/50 rounded-lg'>
                  <ListChecks className='text-primary h-5 w-5 shrink-0' />
                  <div>
                    <p className='text-xs text-muted-foreground'>Features</p>
                    <p className='font-medium text-foreground'>
                      {featureCount} feature{featureCount !== 1 ? 's' : ''} unlocked
                    </p>
                  </div>
                </div>

                <div className='flex items-center gap-3 p-3 bg-muted/50 rounded-lg sm:col-span-2'>
                  <Globe className='text-primary h-5 w-5 shrink-0' />
                  <div>
                    <p className='text-xs text-muted-foreground'>Authorized Domains</p>
                    <p className='font-medium text-foreground break-all'>
                      {license.domains?.join(', ') || 'No restrictions'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className='text-center py-6 text-muted-foreground text-sm'>
                No active license detected. Please activate your product.
              </div>
            )}

            <div className='flex flex-wrap gap-3 pt-2'>
              <Button
                variant='outline'
                size='sm'
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                className='flex items-center gap-2'
              >
                {syncMutation.isPending ? (
                  <EcoMateLoader size="sm" />
                ) : (
                  <RefreshCw className='h-4 w-4' />
                )}
                Sync & Revalidate
              </Button>
              <Button
                variant='secondary'
                size='sm'
                onClick={() => navigate({ to: '/license/activate' })}
                className='flex items-center gap-2'
              >
                <Key className='h-4 w-4' />
                Change License Key
              </Button>
              {isActive && (
                <Button
                  variant='default'
                  size='sm'
                  onClick={() => setUpgradeOpen(true)}
                  className='flex items-center gap-2'
                >
                  <ArrowUpCircle className='h-4 w-4' />
                  Upgrade Plan
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Feature badge summary Card */}
        <Card>
          <CardHeader>
            <CardTitle className='text-lg'>Unlocked Features</CardTitle>
            <CardDescription>Features enabled under your active plan.</CardDescription>
          </CardHeader>
          <CardContent>
            {allOpen ? (
              <p className='text-sm text-muted-foreground'>All {featureCount} catalogue features are unlocked.</p>
            ) : featureCount > 0 ? (
              <div className='flex flex-wrap gap-2'>
                {features.map((feat) => (
                  <Badge key={feat} variant='secondary' className='font-mono text-xs px-2 py-0.5'>
                    {feat}
                  </Badge>
                ))}
              </div>
            ) : (
              <div className='text-center py-6 text-muted-foreground text-sm flex flex-col items-center gap-2'>
                <HelpCircle className='h-8 w-8 text-muted-foreground/50' />
                <p>No special features unlocked or basic mode active.</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {data?.demoMode && !hasRealLicence && (
        <Card>
          <CardHeader>
            <CardTitle className='text-lg'>Demo Provisioning</CardTitle>
            <CardDescription>
              Choose a feature preset for this demo installation.
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-4'>
            <div className='flex flex-wrap items-center gap-3'>
              <select
                aria-label='Demo feature preset'
                value={demoPreset}
                onChange={(e) => setDemoPreset(e.target.value as DemoPreset)}
                className='h-9 rounded-[4px] border bg-background px-2 text-sm'
              >
                <option value='all'>All features</option>
                <option value='none'>No features</option>
                <option value='custom'>Custom selection</option>
              </select>
              <Button
                size='sm'
                onClick={() => demoMutation.mutate()}
                disabled={demoMutation.isPending}
                className='flex items-center gap-2'
              >
                {demoMutation.isPending && <EcoMateLoader size="sm" />}
                Provision Demo Licence
              </Button>
            </div>
            {demoPreset === 'custom' && (
              <div className='grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3'>
                {shared.FEATURE_KEYS.map((key) => (
                  <label key={key} className='flex items-center gap-2 text-xs font-mono'>
                    <Checkbox
                      checked={demoCustom.includes(key)}
                      onCheckedChange={(checked) =>
                        setDemoCustom((prev) =>
                          checked ? [...prev, key] : prev.filter((k) => k !== key),
                        )
                      }
                    />
                    {key}
                  </label>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Button
        variant='ghost'
        size='sm'
        onClick={() => setShowComparison(!showComparison)}
        className='flex items-center gap-2'
      >
        <ListChecks className='h-4 w-4' />
        {showComparison ? 'Hide' : 'Show'} Full Feature Comparison
      </Button>

      {showComparison && (
        <Card>
          <CardHeader>
            <CardTitle>Feature Comparison</CardTitle>
            <CardDescription>
              All available features and their availability in your current plan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FeatureComparison activeFeatures={features} />
          </CardContent>
        </Card>
      )}

      <UpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        currentPlan={license?.plan}
        expiry={license?.expiry}
        featureCount={featureCount}
        dashboardUrl={data?.dashboardUrl}
      />
    </div>
  )
}
