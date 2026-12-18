import { useState, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { systemSettingsApi } from '../storage-api'
import { orderStatusApi } from '@/features/order-statuses/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Radio, Save, ExternalLink, ChevronsUpDown, Lock } from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { TrackingTabs } from './tracking-nav'
import { MetaDestinationsCard, hasConfiguredDestinations } from './meta-destinations-card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProviderHeader, PurchaseTimingFields, InfoTip, FieldLabel } from './tracking-ui'
import { OrderSourcePolicy } from './order-source-policy'
import { PageInfo } from '@/components/page-info'
import { useLicenseStore } from '@/stores/license-store'

/**
 * Locked+upgrade panel for a tracking platform the licence does not
 * include (Q-L7): visible in admin, never configurable, storefront
 * hidden server-side. Links to the existing license-denied upgrade page.
 */
function LockedProviderPanel({ title, feature }: { title: string; feature: string }) {
  return (
    <Card className='overflow-hidden'>
      <CardContent className='flex items-center justify-between gap-4 py-4'>
        <div className='flex min-w-0 items-center gap-2 font-medium'>
          <Lock className='h-4 w-4 shrink-0 text-muted-foreground' />
          {title}
          <Badge variant='secondary'>Not in your plan</Badge>
        </div>
        <Button asChild size='sm' className='rounded-[4px]'>
          <Link to='/license-denied' search={{ feature } as any}>
            Upgrade
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}

export function TrackingSettings() {
  const queryClient = useQueryClient()
  const { data: settings, isLoading } = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => systemSettingsApi.getAll().then(r => r.data),
  })

  const { data: statusList } = useQuery({
    queryKey: ['order-statuses'],
    queryFn: () => orderStatusApi.list().then(r => r.data),
    staleTime: 300000,
  })

  const [metaEnabled, setMetaEnabled] = useState(false)
  const [metaPixelId, setMetaPixelId] = useState('')
  const [metaAccessToken, setMetaAccessToken] = useState('')
  const [metaTestCode, setMetaTestCode] = useState('')
  const [metaTestMode, setMetaTestMode] = useState(false)
  const [tiktokEnabled, setTiktokEnabled] = useState(false)
  const [tiktokPixelCode, setTiktokPixelCode] = useState('')
  const [tiktokAccessToken, setTiktokAccessToken] = useState('')
  const [tiktokTestCode, setTiktokTestCode] = useState('')
  const [tiktokTestMode, setTiktokTestMode] = useState(false)
  const [metaPurchaseMode, setMetaPurchaseMode] = useState('instant')
  const [metaValidatedStatus, setMetaValidatedStatus] = useState('')
  const [tiktokPurchaseMode, setTiktokPurchaseMode] = useState('instant')
  const [tiktokValidatedStatus, setTiktokValidatedStatus] = useState('')
  const [relayEnabled, setRelayEnabled] = useState(false)
  const [ga4Enabled, setGa4Enabled] = useState(false)
  const [ga4MeasurementId, setGa4MeasurementId] = useState('')
  const [ga4ApiSecret, setGa4ApiSecret] = useState('')
  const [ga4ApiSecretSet, setGa4ApiSecretSet] = useState(false)
  const [ga4ServerEvents, setGa4ServerEvents] = useState(false)
  const [googleAdsEnabled, setGoogleAdsEnabled] = useState(false)
  const [googleAdsConversionId, setGoogleAdsConversionId] = useState('')
  const [googleAdsConversionLabel, setGoogleAdsConversionLabel] = useState('')
  const [consentRequired, setConsentRequired] = useState(false)
  const [clarityEnabled, setClarityEnabled] = useState(false)
  const [clarityProjectId, setClarityProjectId] = useState('')
  // Licensed-feature gating: GA4 / Google Ads / Clarity are separate
  // licensed features. Unlicensed = locked+upgrade tab (never hidden in
  // admin, never injected on the storefront). While the licence is still
  // loading, treat as unlocked so a licensed client never sees a locked
  // flash; the backend re-checks the licence on every write and on the
  // public config, so this cannot open a platform by itself.
  const licenseLoaded = useLicenseStore((s) => s.loaded)
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const canMeta = !licenseLoaded || hasFeature('integration_meta')
  const canTiktok = !licenseLoaded || hasFeature('integration_tiktok')
  const canGa4 = !licenseLoaded || hasFeature('integration_ga4')
  const canGoogleAds = !licenseLoaded || hasFeature('integration_google_ads')
  const canClarity = !licenseLoaded || hasFeature('integration_clarity')
  // Step 3 — the destination array is edited as a raw JSON string by the card and
  // written back verbatim (the server validates it).
  const [metaDestinations, setMetaDestinations] = useState('')
  // Legacy fallback visibility: collapsed once destinations exist (their values
  // are then ignored for delivery), expanded while legacy is the active path.
  // null = follow hasDestinations; a user toggle overrides until it flips again.
  const [legacyOpen, setLegacyOpen] = useState<boolean | null>(null)
  const hasDestinations = hasConfiguredDestinations(metaDestinations)
  const isLegacyOpen = legacyOpen ?? !hasDestinations

  useEffect(() => {
    if (settings) {
      setMetaEnabled(settings.tracking_meta_enabled === 'true')
      setMetaPixelId(settings.tracking_meta_pixel_id || '')
      setMetaAccessToken(settings.tracking_meta_access_token || '')
      setMetaTestCode(settings.tracking_meta_test_code || '')
      setMetaTestMode(settings.tracking_meta_test_mode === 'true')
      setMetaPurchaseMode(settings.tracking_meta_purchase_mode || 'instant')
      setMetaValidatedStatus(settings.tracking_meta_validated_status || '')
      setTiktokEnabled(settings.tracking_tiktok_enabled === 'true')
      setTiktokPixelCode(settings.tracking_tiktok_pixel_code || '')
      setTiktokAccessToken(settings.tracking_tiktok_access_token || '')
      setTiktokTestCode(settings.tracking_tiktok_test_code || '')
      setTiktokTestMode(settings.tracking_tiktok_test_mode === 'true')
      setTiktokPurchaseMode(settings.tracking_tiktok_purchase_mode || 'instant')
      setTiktokValidatedStatus(settings.tracking_tiktok_validated_status || '')
      setRelayEnabled(settings.tracking_relay_enabled === 'true')
      setGa4Enabled(settings.tracking_ga4_enabled === 'true')
      setGa4MeasurementId(settings.tracking_ga4_measurement_id || '')
      // The API secret is write-only: the server redacts it on read and
      // reports presence via tracking_ga4_api_secret_set. Empty on save
      // means "keep the stored secret".
      setGa4ApiSecret('')
      setGa4ApiSecretSet(settings.tracking_ga4_api_secret_set === 'true')
      setGa4ServerEvents(settings.tracking_ga4_server_events_enabled === 'true')
      setGoogleAdsEnabled(settings.tracking_google_ads_enabled === 'true')
      setGoogleAdsConversionId(settings.tracking_google_ads_conversion_id || '')
      setGoogleAdsConversionLabel(settings.tracking_google_ads_conversion_label || '')
      setConsentRequired(settings.tracking_consent_required === 'true')
      setClarityEnabled(settings.tracking_clarity_enabled === 'true')
      setClarityProjectId(settings.tracking_clarity_project_id || '')
      setMetaDestinations(settings.tracking_meta_destinations || '')
    }
  }, [settings])

  const setMut = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) => systemSettingsApi.set(key, value),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['system-settings'] }),
  })

  const handleSave = () => {
    if (metaPurchaseMode === 'validated' && !metaValidatedStatus) {
      toast.error('Please select a trigger status for Meta Purchase event');
      return;
    }
    if (tiktokPurchaseMode === 'validated' && !tiktokValidatedStatus) {
      toast.error('Please select a trigger status for TikTok Purchase event');
      return;
    }
    if (canGa4 && ga4Enabled && !/^G-[A-Za-z0-9]{4,20}$/.test(ga4MeasurementId.trim())) {
      toast.error('Enter a valid GA4 Measurement ID (for example G-XXXXXXXXXX)');
      return;
    }
    if (canGa4 && ga4Enabled && ga4ServerEvents && !ga4ApiSecret && !ga4ApiSecretSet) {
      toast.error('GA4 server-side events need a Measurement Protocol API secret');
      return;
    }
    if (canGoogleAds && googleAdsEnabled && !/^(AW-)?[0-9]{3,15}$/.test(googleAdsConversionId.trim())) {
      toast.error('Enter a valid Google Ads Conversion ID (for example AW-123456789)');
      return;
    }
    if (canClarity && clarityEnabled && !/^[A-Za-z0-9]{6,20}$/.test(clarityProjectId.trim())) {
      toast.error('Enter a valid Microsoft Clarity Project ID');
      return;
    }
    const updates = [
      { key: 'tracking_meta_enabled', value: String(metaEnabled) },
      { key: 'tracking_meta_pixel_id', value: metaPixelId },
      { key: 'tracking_meta_access_token', value: metaAccessToken },
      { key: 'tracking_meta_test_code', value: metaTestCode },
      { key: 'tracking_meta_test_mode', value: String(metaTestMode) },
      { key: 'tracking_meta_purchase_mode', value: metaPurchaseMode },
      { key: 'tracking_meta_validated_status', value: metaValidatedStatus },
      { key: 'tracking_tiktok_enabled', value: String(tiktokEnabled) },
      { key: 'tracking_tiktok_pixel_code', value: tiktokPixelCode },
      { key: 'tracking_tiktok_access_token', value: tiktokAccessToken },
      { key: 'tracking_tiktok_test_code', value: tiktokTestCode },
      { key: 'tracking_tiktok_test_mode', value: String(tiktokTestMode) },
      { key: 'tracking_tiktok_purchase_mode', value: tiktokPurchaseMode },
      { key: 'tracking_tiktok_validated_status', value: tiktokValidatedStatus },
      { key: 'tracking_relay_enabled', value: String(relayEnabled) },
      { key: 'tracking_meta_destinations', value: metaDestinations },
      { key: 'tracking_ga4_enabled', value: String(ga4Enabled) },
      { key: 'tracking_ga4_measurement_id', value: ga4MeasurementId.trim() },
      { key: 'tracking_ga4_api_secret', value: ga4ApiSecret },
      { key: 'tracking_ga4_server_events_enabled', value: String(ga4ServerEvents) },
      { key: 'tracking_google_ads_enabled', value: String(googleAdsEnabled) },
      { key: 'tracking_google_ads_conversion_id', value: googleAdsConversionId.trim() },
      { key: 'tracking_google_ads_conversion_label', value: googleAdsConversionLabel.trim() },
      { key: 'tracking_consent_required', value: String(consentRequired) },
      { key: 'tracking_clarity_enabled', value: String(clarityEnabled) },
      { key: 'tracking_clarity_project_id', value: clarityProjectId.trim() },
    ]

    // Never write a locked platform's keys — the backend would reject
    // them (403 FEATURE_NOT_INCLUDED) and fail the whole save.
    const entitledUpdates = updates.filter((u) => {
      if (u.key.startsWith('tracking_meta_')) return canMeta
      if (u.key.startsWith('tracking_tiktok_')) return canTiktok
      if (u.key.startsWith('tracking_ga4_')) return canGa4
      if (u.key.startsWith('tracking_google_ads_')) return canGoogleAds
      if (u.key.startsWith('tracking_clarity_')) return canClarity
      return true
    })

    Promise.all(entitledUpdates.map(u => setMut.mutateAsync(u)))
      .then(() => toast.success('Tracking settings saved successfully'))
      .catch(() => toast.error('Failed to save some settings'))
  }

  if (isLoading) return <div className='flex items-center justify-center min-h-[400px]'><EcoMateLoader size="md" className='text-primary' /></div>

  return (
    <div className='space-y-4 w-full pb-8'>
      <div className='flex items-center gap-1.5'>
        <h2 className='text-xl font-bold tracking-tight'>Tracking Configuration</h2>
        <PageInfo text="Configure Meta (Facebook) Conversions API and TikTok Events API for server-side event tracking." />
      </div>
      <TrackingTabs />
      <OrderSourcePolicy />
      <Separator className='my-6' />

      {/* Tracking pipeline relay — global kill switch for every provider. */}
      <Card className='overflow-hidden'>
        <CardContent className='flex items-center justify-between gap-4 py-4'>
          <div className='min-w-0'>
            <div className='flex items-center gap-2 font-medium'>
              <Radio className='h-4 w-4 shrink-0 text-primary' />
              Tracking Pipeline (Relay)
            </div>
            <p className='mt-0.5 text-xs text-muted-foreground'>
              When OFF, events are captured but <span className='font-medium'>not sent</span> to any provider.
            </p>
          </div>
          <Switch checked={relayEnabled} onCheckedChange={setRelayEnabled} aria-label='Tracking pipeline relay enabled' />
        </CardContent>
      </Card>

      {/* Consent banner — default OFF. When ON, the storefront shows a
          consent banner and loads no tracking script until the shopper
          accepts. Applies to every provider below. */}
      <Card className='overflow-hidden'>
        <CardContent className='flex items-center justify-between gap-4 py-4'>
          <div className='flex min-w-0 items-center gap-2 font-medium'>
            <Radio className='h-4 w-4 shrink-0 text-primary' />
            Consent banner
            <InfoTip label='Consent banner' text='When ON, shoppers see a consent banner on the storefront and no tracking script loads until they accept. When OFF, tracking loads as configured with no banner.' />
          </div>
          <Switch checked={consentRequired} onCheckedChange={setConsentRequired} aria-label='Consent banner enabled' />
        </CardContent>
      </Card>

      {/* Provider navigation — one provider's configuration visible at a time. */}
      <Tabs defaultValue='meta' className='w-full'>
        <TabsList className='grid h-auto w-full grid-cols-3 sm:w-auto sm:min-w-[24rem] sm:grid-cols-5' aria-label='Tracking providers'>
          <TabsTrigger value='meta' className='gap-2'>
            {canMeta
              ? <span className={metaEnabled ? 'h-1.5 w-1.5 rounded-full bg-emerald-500' : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/40'} aria-hidden />
              : <Lock className='h-3 w-3 text-muted-foreground' aria-hidden />}
            Meta
          </TabsTrigger>
          <TabsTrigger value='tiktok' className='gap-2'>
            {canTiktok
              ? <span className={tiktokEnabled ? 'h-1.5 w-1.5 rounded-full bg-emerald-500' : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/40'} aria-hidden />
              : <Lock className='h-3 w-3 text-muted-foreground' aria-hidden />}
            TikTok
          </TabsTrigger>
          <TabsTrigger value='ga4' className='gap-2'>
            {canGa4
              ? <span className={ga4Enabled ? 'h-1.5 w-1.5 rounded-full bg-emerald-500' : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/40'} aria-hidden />
              : <Lock className='h-3 w-3 text-muted-foreground' aria-hidden />}
            GA4
          </TabsTrigger>
          <TabsTrigger value='google-ads' className='gap-2'>
            {canGoogleAds
              ? <span className={googleAdsEnabled ? 'h-1.5 w-1.5 rounded-full bg-emerald-500' : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/40'} aria-hidden />
              : <Lock className='h-3 w-3 text-muted-foreground' aria-hidden />}
            Google Ads
          </TabsTrigger>
          <TabsTrigger value='clarity' className='gap-2'>
            {canClarity
              ? <span className={clarityEnabled ? 'h-1.5 w-1.5 rounded-full bg-emerald-500' : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/40'} aria-hidden />
              : <Lock className='h-3 w-3 text-muted-foreground' aria-hidden />}
            Clarity
          </TabsTrigger>
        </TabsList>

        <TabsContent value='meta' className='mt-6 space-y-4'>
          {!canMeta ? (
            <LockedProviderPanel title='Meta (Facebook)' feature='integration_meta' />
          ) : (<>
          {/* Provider-level Meta delivery settings — always visible. These apply
              whether delivery runs through destinations or the legacy fallback:
              tracking_meta_enabled, tracking_meta_purchase_mode,
              tracking_meta_validated_status. No per-destination purchase mode. */}
          <Card className='overflow-hidden'>
            <CardHeader className='pb-4'>
              <ProviderHeader title='Meta (Facebook)' enabled={metaEnabled} onToggle={setMetaEnabled} />
              <CardDescription>
                Delivery settings apply to every Meta destination.
              </CardDescription>
            </CardHeader>
            <CardContent className={metaEnabled ? '' : 'opacity-50 pointer-events-none'}>
              <PurchaseTimingFields
                idPrefix='meta'
                mode={metaPurchaseMode}
                onModeChange={(v) => { setMetaPurchaseMode(v); if (v === 'instant') setMetaValidatedStatus(''); }}
                status={metaValidatedStatus}
                onStatusChange={setMetaValidatedStatus}
                statusList={statusList}
              />
            </CardContent>
          </Card>

          {/* Step 3 — Meta destinations (multi-pixel + multi-CAPI) */}
          <MetaDestinationsCard
            raw={metaDestinations}
            onChange={setMetaDestinations}
            disabled={setMut.isPending}
          />

      {/* Legacy single-pixel credentials — fallback only. Collapsed while a
          destination exists (these values are then ignored for delivery);
          expanded while legacy is the active delivery path. Backend keys are
          unchanged; this is a presentation change only. */}
      <Collapsible open={isLegacyOpen} onOpenChange={setLegacyOpen}>
        <Card className='overflow-hidden'>
          <CardHeader className='pb-4'>
            <div className='flex items-center justify-between'>
              <div className='flex items-center gap-2 mb-1'>
                <Radio className='h-5 w-5 text-primary' />
                <CardTitle className='text-xl'>Legacy Meta Configuration</CardTitle>
                <Badge variant='secondary'>Fallback only</Badge>
              </div>
              <CollapsibleTrigger asChild>
                <Button type='button' variant='ghost' size='sm'>
                  {isLegacyOpen ? 'Hide' : 'Show'}
                  <ChevronsUpDown className='h-4 w-4 ml-1' />
                </Button>
              </CollapsibleTrigger>
            </div>
            <CardDescription>
              {hasDestinations
                ? 'Not used while Meta destinations exist above — delivery uses the destinations. Kept for reference and rollback.'
                : 'Used only when no Meta destination is configured above. Add a destination to switch to multi-pixel delivery.'}
            </CardDescription>
          </CardHeader>
          <CollapsibleContent>
            <CardContent>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label htmlFor='meta-pixel-id'>Pixel ID</Label>
                  <Input
                    id='meta-pixel-id'
                    value={metaPixelId}
                    onChange={e => setMetaPixelId(e.target.value)}
                    placeholder='123456789012345'
                    className='bg-background/50'
                  />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='meta-access-token'>Access Token</Label>
                  <Input
                    id='meta-access-token'
                    type='password'
                    value={metaAccessToken}
                    onChange={e => setMetaAccessToken(e.target.value)}
                    placeholder='EAA...'
                    className='bg-background/50'
                  />
                </div>
              </div>

              <div className='grid gap-4 sm:grid-cols-2 mt-4'>
                <div className='space-y-2'>
                  <Label htmlFor='meta-test-code'>Test Event Code (Optional)</Label>
                  <Input
                    id='meta-test-code'
                    value={metaTestCode}
                    onChange={e => setMetaTestCode(e.target.value)}
                    placeholder='TEST12345'
                    className='bg-background/50'
                  />
                  <p className='text-xs text-muted-foreground'>
                    Use this to test server-side events in Meta Events Manager. Leave empty for production.
                  </p>
                </div>
                <div className='flex items-center justify-between rounded-lg border bg-background/50 px-3 py-2'>
                  <div className='space-y-0.5'>
                    <Label htmlFor='meta-test-mode'>Enable Test Mode</Label>
                    <p className='text-xs text-muted-foreground'>
                      Route events to the Meta Test Events tool (must be on with a test code to see server events).
                    </p>
                  </div>
                  <Switch id='meta-test-mode' checked={metaTestMode} onCheckedChange={setMetaTestMode} />
                </div>
              </div>

              <div className='mt-4'>
                <a
                  href='https://developers.facebook.com/docs/marketing-api/conversions-api/get-started'
                  target='_blank'
                  rel='noreferrer'
                  className='text-sm text-primary hover:underline inline-flex items-center gap-1'
                >
                  How to get Meta CAPI credentials <ExternalLink className='h-3 w-3' />
                </a>
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
          </>)}
        </TabsContent>

        {/* TikTok — same visual language as Meta (header + purchase timing +
            connection), but a SINGLE pixel connection: the backend and browser
            currently support one TikTok destination only, so there is no Add
            Destination control here. */}
        <TabsContent value='tiktok' className='mt-6 space-y-4'>
          {!canTiktok ? (
            <LockedProviderPanel title='TikTok Events API' feature='integration_tiktok' />
          ) : (<>
          <Card className='overflow-hidden'>
            <CardHeader className='pb-4'>
              <ProviderHeader title='TikTok Events API' enabled={tiktokEnabled} onToggle={setTiktokEnabled} />
              <CardDescription>
                Server-side event tracking via TikTok Events API. Single pixel connection.
              </CardDescription>
            </CardHeader>
            <CardContent className={tiktokEnabled ? 'space-y-4' : 'space-y-4 opacity-50 pointer-events-none'}>
              <PurchaseTimingFields
                idPrefix='tiktok'
                mode={tiktokPurchaseMode}
                onModeChange={(v) => { setTiktokPurchaseMode(v); if (v === 'instant') setTiktokValidatedStatus(''); }}
                status={tiktokValidatedStatus}
                onStatusChange={setTiktokValidatedStatus}
                statusList={statusList}
              />
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label htmlFor='tiktok-pixel-code'>Pixel Code</Label>
                  <Input
                    id='tiktok-pixel-code'
                    value={tiktokPixelCode}
                    onChange={e => setTiktokPixelCode(e.target.value)}
                    placeholder='CABC12345'
                    className='bg-background/50'
                  />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='tiktok-access-token'>Access Token</Label>
                  <Input
                    id='tiktok-access-token'
                    type='password'
                    value={tiktokAccessToken}
                    onChange={e => setTiktokAccessToken(e.target.value)}
                    placeholder='tt...'
                    className='bg-background/50'
                  />
                </div>
              </div>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label htmlFor='tiktok-test-code'>Test Event Code (Optional)</Label>
                  <Input
                    id='tiktok-test-code'
                    value={tiktokTestCode}
                    onChange={e => setTiktokTestCode(e.target.value)}
                    placeholder='Test event UUID from TikTok'
                    className='bg-background/50'
                  />
                  <p className='text-xs text-muted-foreground'>
                    TikTok Events Manager → Test Events gives a test code UUID. Leave empty for production.
                  </p>
                </div>
                <div className='flex items-center justify-between rounded-lg border bg-background/50 px-3 py-2'>
                  <div className='space-y-0.5'>
                    <Label htmlFor='tiktok-test-mode'>Enable Test Mode</Label>
                    <p className='text-xs text-muted-foreground'>
                      Route events to the TikTok Test Events tool.
                    </p>
                  </div>
                  <Switch id='tiktok-test-mode' checked={tiktokTestMode} onCheckedChange={setTiktokTestMode} />
                </div>
              </div>
              <div>
                <a
                  href='https://ads.tiktok.com/help/article/evnts-api-get-started'
                  target='_blank'
                  rel='noreferrer'
                  className='text-sm text-primary hover:inline-flex items-center gap-1'
                >
                  How to get TikTok Events API credentials <ExternalLink className='h-3 w-3' />
                </a>
              </div>
            </CardContent>
          </Card>
          </>)}
        </TabsContent>

        {/* GA4 — client-configured. Browser tracking is flat; server-side
            events are an opt-in toggle inside this feature. */}
        <TabsContent value='ga4' className='mt-6 space-y-4'>
          {!canGa4 ? (
            <LockedProviderPanel title='Google Analytics 4 (GA4)' feature='integration_ga4' />
          ) : (
          <Card className='overflow-hidden'>
            <CardHeader className='pb-4'>
              <ProviderHeader title='Google Analytics 4 (GA4)' enabled={ga4Enabled} onToggle={setGa4Enabled} />
            </CardHeader>
            <CardContent className={ga4Enabled ? 'space-y-4' : 'space-y-4 opacity-50 pointer-events-none'}>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <FieldLabel htmlFor='ga4-measurement-id' tip='Storefront traffic and sales in Google Analytics. Separate from Google Ads tracking.'>Measurement ID</FieldLabel>
                  <Input
                    id='ga4-measurement-id'
                    value={ga4MeasurementId}
                    onChange={e => setGa4MeasurementId(e.target.value)}
                    placeholder='G-XXXXXXXXXX'
                    className='bg-background/50'
                  />
                </div>
                <div className='space-y-2'>
                  <FieldLabel htmlFor='ga4-api-secret' tip='Measurement Protocol API secret from GA4 Admin → Data Streams. Only needed for server-side events.'>API Secret (server events)</FieldLabel>
                  <Input
                    id='ga4-api-secret'
                    type='password'
                    value={ga4ApiSecret}
                    onChange={e => setGa4ApiSecret(e.target.value)}
                    placeholder={ga4ApiSecretSet ? '•••••••• (stored)' : 'Measurement Protocol API secret'}
                    className='bg-background/50'
                  />
                </div>
              </div>
              <div className='flex items-center justify-between rounded-[4px] border bg-background/50 px-3 py-2'>
                <div className='flex items-center gap-1.5'>
                  <Label htmlFor='ga4-server-events'>Server-side events</Label>
                  <InfoTip label='Server-side events' text='Also send purchase and refund events from the server, deduplicated against the browser event. Browser tracking stays on either way.' />
                </div>
                <Switch id='ga4-server-events' checked={ga4ServerEvents} onCheckedChange={setGa4ServerEvents} />
              </div>
              <a
                href='https://developers.google.com/analytics/devguides/collection/ga4'
                target='_blank'
                rel='noreferrer'
                className='text-sm text-primary hover:underline inline-flex items-center gap-1'
              >
                GA4 setup guide <ExternalLink className='h-3 w-3' />
              </a>
            </CardContent>
          </Card>
          )}
        </TabsContent>

        {/* Google Ads — client-configured conversion tracking. */}
        <TabsContent value='google-ads' className='mt-6 space-y-4'>
          {!canGoogleAds ? (
            <LockedProviderPanel title='Google Ads' feature='integration_google_ads' />
          ) : (
          <Card className='overflow-hidden'>
            <CardHeader className='pb-4'>
              <ProviderHeader title='Google Ads' enabled={googleAdsEnabled} onToggle={setGoogleAdsEnabled} />
            </CardHeader>
            <CardContent className={googleAdsEnabled ? 'space-y-4' : 'space-y-4 opacity-50 pointer-events-none'}>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <FieldLabel htmlFor='google-ads-conversion-id' tip='From Google Ads → Tools → Conversions. The AW- prefix is optional.'>Conversion ID</FieldLabel>
                  <Input
                    id='google-ads-conversion-id'
                    value={googleAdsConversionId}
                    onChange={e => setGoogleAdsConversionId(e.target.value)}
                    placeholder='AW-123456789'
                    className='bg-background/50'
                  />
                </div>
                <div className='space-y-2'>
                  <FieldLabel htmlFor='google-ads-conversion-label' tip='The conversion label for server-side offline conversion uploads. Leave empty if you do not use them.'>Conversion Label</FieldLabel>
                  <Input
                    id='google-ads-conversion-label'
                    value={googleAdsConversionLabel}
                    onChange={e => setGoogleAdsConversionLabel(e.target.value)}
                    placeholder='Conversion label'
                    className='bg-background/50'
                  />
                </div>
              </div>
              <a
                href='https://support.google.com/google-ads/answer/1722054'
                target='_blank'
                rel='noreferrer'
                className='text-sm text-primary hover:underline inline-flex items-center gap-1'
              >
                Google Ads conversion setup guide <ExternalLink className='h-3 w-3' />
              </a>
            </CardContent>
          </Card>
          )}
        </TabsContent>

        {/* Microsoft Clarity — browser-only heatmaps and session replay. */}
        <TabsContent value='clarity' className='mt-6 space-y-4'>
          {!canClarity ? (
            <LockedProviderPanel title='Microsoft Clarity' feature='integration_clarity' />
          ) : (
          <Card className='overflow-hidden'>
            <CardHeader className='pb-4'>
              <ProviderHeader title='Microsoft Clarity' enabled={clarityEnabled} onToggle={setClarityEnabled} />
            </CardHeader>
            <CardContent className={clarityEnabled ? 'space-y-4' : 'space-y-4 opacity-50 pointer-events-none'}>
              <div className='space-y-2 sm:max-w-sm'>
                <FieldLabel htmlFor='clarity-project-id' tip='Heatmaps and session recordings on the storefront. Clarity project → Settings → Overview → Project ID.'>Project ID</FieldLabel>
                <Input
                  id='clarity-project-id'
                  value={clarityProjectId}
                  onChange={e => setClarityProjectId(e.target.value)}
                  placeholder='abc123xyz9'
                  className='bg-background/50'
                />
              </div>
              <a
                href='https://clarity.microsoft.com'
                target='_blank'
                rel='noreferrer'
                className='text-sm text-primary hover:underline inline-flex items-center gap-1'
              >
                Open Microsoft Clarity <ExternalLink className='h-3 w-3' />
              </a>
            </CardContent>
          </Card>
          )}
        </TabsContent>
      </Tabs>

      <div className='sticky bottom-4 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 p-4 bg-muted/80 backdrop-blur rounded-lg border border-dashed border-muted-foreground/20 shadow-lg'>
        <div className='text-sm text-muted-foreground'>
          Changes will take effect immediately. Tracked events include PageView, AddToCart, Purchase, and more.
        </div>
        <Button onClick={handleSave} size='lg' className='w-full sm:w-auto px-4 sm:px-8 shadow-lg shadow-primary/20 transition-all hover:scale-[1.02]' disabled={setMut.isPending}>
          {setMut.isPending ? <EcoMateLoader size="sm" className='mr-2 text-white dark:text-white' /> : <Save className='h-4 w-4 mr-2' />}
          Save Changes
        </Button>
      </div>
    </div>
  )
}
