import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Lock } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useLicenseStore } from '@/stores/license-store'
import {
  CHANNEL_LABELS,
  INBOX_CHANNELS,
  INBOX_CHANNEL_FEATURES,
  inboxApi,
  inboxErrorMessage,
  type InboxChannel,
} from './api'
import { ChannelBadge, ChannelLockedNote, InboxGate, InfoTip } from './shared'

/**
 * Unified Inbox BYO settings (Boss Q-C1/Q-C2): the client registers their
 * OWN Meta app and WhatsApp Business number and pastes the credentials
 * here — no EcoMate central app, no relay, no per-tenant whitelisting.
 * Secrets are write-only (masked, blank on save keeps the stored value).
 * Each channel is independently enabled and licence-gated by its micro
 * add-on: locked + upgrade state when the micro is not in the licence.
 */
export function InboxSettings() {
  return (
    <InboxGate>
      <InboxSettingsForm />
    </InboxGate>
  )
}

function CopyField({ label, value, info }: { label: string; value: string; info: string }) {
  const copy = () => {
    navigator.clipboard?.writeText(value).then(
      () => toast.success('Copied'),
      () => toast.error('Copy failed — select and copy manually'),
    )
  }
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Label>{label}</Label>
        <InfoTip label={label}>{info}</InfoTip>
      </div>
      <div className="flex gap-1">
        <Input value={value} readOnly className="h-8 font-mono text-xs" aria-label={label} />
        <Button
          type="button"
          variant="outline"
          className="h-8 shrink-0 px-2"
          aria-label={`Copy ${label}`}
          disabled={!value}
          onClick={copy}
        >
          <Copy className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}

function SecretField({
  id,
  label,
  value,
  saved,
  onChange,
}: {
  id: string
  label: string
  value: string
  saved: boolean
  onChange: (v: string) => void
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={saved ? '•••••••• (saved — leave blank to keep)' : ''}
        className="h-8"
      />
    </div>
  )
}

function InboxSettingsForm() {
  const queryClient = useQueryClient()
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const licenseLoaded = useLicenseStore((s) => s.loaded)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['inbox-settings'],
    queryFn: inboxApi.settings.get,
  })
  const channelsQuery = useQuery({
    queryKey: ['inbox-channels'],
    queryFn: inboxApi.channels,
  })

  const [form, setForm] = useState({
    metaAppId: '',
    metaAppSecret: '',
    metaPageId: '',
    metaPageAccessToken: '',
    instagramAccountId: '',
    wabaId: '',
    whatsappPhoneNumberId: '',
    whatsappAccessToken: '',
  })
  const [enabled, setEnabled] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!data) return
    setForm({
      metaAppId: data.meta.appId,
      metaAppSecret: '',
      metaPageId: data.meta.pageId,
      metaPageAccessToken: '',
      instagramAccountId: data.meta.instagramAccountId,
      wabaId: data.whatsapp.wabaId,
      whatsappPhoneNumberId: data.whatsapp.phoneNumberId,
      whatsappAccessToken: '',
    })
    setEnabled(data.channels)
  }, [data])

  const save = useMutation({
    mutationFn: () =>
      inboxApi.settings.update({
        meta: {
          appId: form.metaAppId.trim(),
          appSecret: form.metaAppSecret || undefined,
          pageId: form.metaPageId.trim(),
          pageAccessToken: form.metaPageAccessToken || undefined,
          instagramAccountId: form.instagramAccountId.trim(),
        },
        whatsapp: {
          wabaId: form.wabaId.trim(),
          phoneNumberId: form.whatsappPhoneNumberId.trim(),
          accessToken: form.whatsappAccessToken || undefined,
        },
        channels: enabled,
      }),
    onSuccess: () => {
      toast.success('Inbox settings saved')
      queryClient.invalidateQueries({ queryKey: ['inbox-settings'] })
      queryClient.invalidateQueries({ queryKey: ['inbox-channels'] })
    },
    onError: (e) => toast.error(inboxErrorMessage(e, 'Inbox settings could not be saved')),
  })

  if (isLoading) {
    return <p className="p-1 text-sm text-muted-foreground">Loading inbox settings…</p>
  }
  if (isError || !data) {
    return (
      <div className="p-1 text-sm">
        <p className="text-muted-foreground">Inbox settings could not be loaded.</p>
        <Button variant="outline" className="mt-2 h-8 px-3" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const channelLocked = (ch: InboxChannel) =>
    licenseLoaded && !hasFeature(INBOX_CHANNEL_FEATURES[ch])
  const channelState = (ch: InboxChannel) =>
    (channelsQuery.data ?? []).find((s) => s.channel === ch)

  // Server-provided webhook details win; the derived URL is only a
  // display fallback until the backend returns its own (WS-B contract).
  const webhookUrl =
    data.webhookUrl || `${window.location.origin}/api/inbox/webhooks/meta`

  return (
    <div className="w-full max-w-3xl space-y-4">
      <div className="flex items-center gap-1">
        <h2 className="text-lg font-semibold">Unified Inbox</h2>
        <InfoTip label="Unified Inbox settings">
          Connect your own Meta app and WhatsApp Business number. Messages
          come straight to your store — nothing passes through a shared
          EcoMate app.
        </InfoTip>
      </div>

      {/* Channels: per-channel enable + licence micro gate */}
      <Card className="rounded">
        <CardHeader className="px-4 py-3">
          <CardTitle className="text-base">Channels</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 px-4 pb-4">
          {INBOX_CHANNELS.map((ch) => {
            const locked = channelLocked(ch)
            const state = channelState(ch)
            const key = ch.toLowerCase()
            return (
              <div
                key={ch}
                className="flex flex-wrap items-center gap-2 rounded border px-3 py-2"
              >
                <ChannelBadge channel={ch} />
                <span className="text-sm font-medium">{CHANNEL_LABELS[ch]}</span>
                {state?.accountName && (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {state.accountName}
                  </span>
                )}
                {state && (
                  <span className="text-xs text-muted-foreground">
                    {state.connected
                      ? 'Connected'
                      : state.configured
                        ? 'Configured'
                        : 'Not connected'}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-2">
                  {locked ? (
                    <Lock className="h-4 w-4 text-muted-foreground" aria-label="Locked" />
                  ) : (
                    <Switch
                      checked={enabled[key] ?? false}
                      onCheckedChange={(v) =>
                        setEnabled((e) => ({ ...e, [key]: v }))
                      }
                      aria-label={`Enable ${CHANNEL_LABELS[ch]}`}
                    />
                  )}
                </span>
                {locked && (
                  <div className="w-full">
                    <ChannelLockedNote
                      channel={CHANNEL_LABELS[ch]}
                      feature={INBOX_CHANNEL_FEATURES[ch]}
                    />
                  </div>
                )}
                {ch === 'WEBSITE' && licenseLoaded && !hasFeature('storefront_live_chat') && (
                  <div className="w-full">
                    <ChannelLockedNote channel="Live chat" feature="storefront_live_chat" />
                  </div>
                )}
                {state?.lastError && (
                  <p className="w-full text-xs text-destructive">{state.lastError}</p>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* BYO Meta app (Messenger + Instagram) */}
      <Card className="rounded">
        <CardHeader className="px-4 py-3">
          <div className="flex items-center gap-1">
            <CardTitle className="text-base">Your Meta app</CardTitle>
            <InfoTip label="Your Meta app">
              Create an app in your own Meta developer account, add Messenger
              and Instagram, then paste its details here. Add the webhook
              URL and verify token below in the app's webhook settings.
            </InfoTip>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="inbox-meta-app-id">Meta App ID</Label>
            <Input
              id="inbox-meta-app-id"
              value={form.metaAppId}
              onChange={(e) => set({ metaAppId: e.target.value })}
              className="h-8"
            />
          </div>
          <SecretField
            id="inbox-meta-app-secret"
            label="Meta App Secret"
            value={form.metaAppSecret}
            saved={data.meta.hasAppSecret}
            onChange={(v) => set({ metaAppSecret: v })}
          />
          <div className="space-y-1">
            <Label htmlFor="inbox-meta-page-id">Facebook Page ID</Label>
            <Input
              id="inbox-meta-page-id"
              value={form.metaPageId}
              onChange={(e) => set({ metaPageId: e.target.value })}
              className="h-8"
            />
          </div>
          <SecretField
            id="inbox-meta-page-token"
            label="Page Access Token"
            value={form.metaPageAccessToken}
            saved={data.meta.hasPageAccessToken}
            onChange={(v) => set({ metaPageAccessToken: v })}
          />
          <div className="space-y-1">
            <Label htmlFor="inbox-instagram-id">Instagram Account ID</Label>
            <Input
              id="inbox-instagram-id"
              value={form.instagramAccountId}
              onChange={(e) => set({ instagramAccountId: e.target.value })}
              className="h-8"
            />
          </div>
        </CardContent>
      </Card>

      {/* BYO WhatsApp */}
      <Card className="rounded">
        <CardHeader className="px-4 py-3">
          <div className="flex items-center gap-1">
            <CardTitle className="text-base">Your WhatsApp Business account</CardTitle>
            <InfoTip label="Your WhatsApp Business account">
              Use your own WhatsApp Business account (WABA) and phone number
              from Meta Business settings. Paste the IDs and a permanent
              access token here.
            </InfoTip>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="inbox-waba-id">WhatsApp Business Account ID</Label>
            <Input
              id="inbox-waba-id"
              value={form.wabaId}
              onChange={(e) => set({ wabaId: e.target.value })}
              className="h-8"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="inbox-wa-phone-id">WhatsApp Phone Number ID</Label>
            <Input
              id="inbox-wa-phone-id"
              value={form.whatsappPhoneNumberId}
              onChange={(e) => set({ whatsappPhoneNumberId: e.target.value })}
              className="h-8"
            />
          </div>
          <SecretField
            id="inbox-wa-token"
            label="WhatsApp Access Token"
            value={form.whatsappAccessToken}
            saved={data.whatsapp.hasAccessToken}
            onChange={(v) => set({ whatsappAccessToken: v })}
          />
        </CardContent>
      </Card>

      {/* Webhook details to paste into the client's own Meta app */}
      <Card className="rounded">
        <CardHeader className="px-4 py-3">
          <CardTitle className="text-base">Webhook</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-4 pb-4">
          <CopyField
            label="Webhook URL"
            value={webhookUrl}
            info="Paste this as the callback URL in your Meta app's webhook settings for Messenger, Instagram and WhatsApp."
          />
          <CopyField
            label="Verify Token"
            value={data.verifyToken}
            info="Paste this as the verify token in your Meta app's webhook settings. Save these settings first if it is empty."
          />
        </CardContent>
      </Card>

      <Button className="h-9 px-4" disabled={save.isPending} onClick={() => save.mutate()}>
        Save inbox settings
      </Button>
    </div>
  )
}
