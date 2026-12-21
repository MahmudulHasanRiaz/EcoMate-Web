import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Link2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { copyToClipboard } from '@/lib/clipboard'
import { formatCountdown, parseMigrationUrl } from '../chunk-upload'
import {
  useApproveCutover,
  useConnectLive,
  useCreateSession,
  useExtendSession,
  useRevokeSession,
} from '../hooks'
import type {
  CreateSessionResponse,
  MigrationMode,
  MigrationOffer,
  MigrationTargetKind,
} from '../types'
import {
  ConfirmDialog,
  ModeRadio,
  ReplaceConfirmDialog,
  StatusBadge,
  errorMessage,
  useReplaceConfirm,
} from './shared'

const VALIDITY_OPTIONS = [1, 6, 12, 24, 72]

function ValiditySelect({
  value,
  onChange,
  label,
}: {
  value: number
  onChange: (hours: number) => void
  label: string
}) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-36 rounded-[4px]" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VALIDITY_OPTIONS.map((h) => (
          <SelectItem key={h} value={String(h)}>
            {h === 1 ? '1 hour' : `${h} hours`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function OfferRow({ offer, now }: { offer: MigrationOffer; now: number }) {
  const approveCutover = useApproveCutover()
  const extend = useExtendSession()
  const revoke = useRevokeSession()
  const [extendHours, setExtendHours] = useState(12)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const active = offer.status === 'active'

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[4px] border p-3">
      <StatusBadge status={offer.status} />
      <span className="text-sm text-muted-foreground">
        <span>Expires in</span>{' '}
        <span data-no-translate>{formatCountdown(offer.expiresAt, now)}</span>
      </span>
      <span
        className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
        data-no-translate
      >
        {new Date(offer.expiresAt).toLocaleString()}
      </span>
      {offer.url && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => copyToClipboard(offer.url as string, 'Migration URL')}
        >
          <Copy className="mr-1 h-3.5 w-3.5" />
          Copy
        </Button>
      )}
      {active && offer.cutoverRequested && (
        <Button
          size="sm"
          disabled={approveCutover.isPending}
          onClick={() =>
            approveCutover.mutate(offer.id, {
              onSuccess: () => toast.success('Cutover approved'),
              onError: (err) =>
                toast.error(errorMessage(err, 'Could not approve cutover')),
            })
          }
        >
          Approve cutover
        </Button>
      )}
      {active && (
        <>
          <ValiditySelect
            value={extendHours}
            onChange={setExtendHours}
            label="Extend by"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={extend.isPending}
            onClick={() =>
              extend.mutate(
                { id: offer.id, hours: extendHours },
                {
                  onSuccess: () => toast.success('Migration link extended'),
                  onError: (err) =>
                    toast.error(errorMessage(err, 'Could not extend the link')),
                },
              )
            }
          >
            Extend
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            onClick={() => setRevokeOpen(true)}
          >
            Revoke
          </Button>
        </>
      )}
      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        title="Revoke migration link?"
        description="The link stops working at once. A migration already claimed from it can never be applied."
        confirmLabel="Revoke link"
        isPending={revoke.isPending}
        onConfirm={() =>
          revoke.mutate(offer.id, {
            onSuccess: () => {
              toast.success('Migration link revoked')
              setRevokeOpen(false)
            },
            onError: (err) =>
              toast.error(errorMessage(err, 'Could not revoke the link')),
          })
        }
      />
    </div>
  )
}

export function LiveSection({
  offers,
  storeName,
  counts,
}: {
  offers: MigrationOffer[]
  storeName?: string
  counts?: Record<string, number>
}) {
  const create = useCreateSession()
  const connect = useConnectLive()
  const replaceConfirm = useReplaceConfirm()

  const [mode, setMode] = useState<MigrationMode>('replace')
  const [targetKind, setTargetKind] = useState<MigrationTargetKind>('multi')
  const [validity, setValidity] = useState(12)
  const [stepUp, setStepUp] = useState('')
  const [preApprove, setPreApprove] = useState(false)
  const [created, setCreated] = useState<CreateSessionResponse | null>(null)

  const [connectUrl, setConnectUrl] = useState('')
  const [connectMode, setConnectMode] = useState<MigrationMode>('replace')
  const [connectStepUp, setConnectStepUp] = useState('')
  const [allowPrivate, setAllowPrivate] = useState(false)

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])

  const handleCreate = () => {
    if (!stepUp) {
      toast.error('Enter your password to continue')
      return
    }
    create.mutate(
      { mode, validityHours: validity, targetKind, stepUpPassword: stepUp, preApproveCutover: preApprove },
      {
        onSuccess: (data) => {
          setCreated(data)
          setStepUp('')
          toast.success('Migration link created')
        },
        onError: (err) =>
          toast.error(errorMessage(err, 'Could not create the link')),
      },
    )
  }

  const handleConnect = () => {
    const parsed = parseMigrationUrl(connectUrl)
    if (!parsed) {
      toast.error('Paste the full migration URL from the source store')
      return
    }
    if (!connectStepUp) {
      toast.error('Enter your password to continue')
      return
    }
    if (parsed.isPrivate && !allowPrivate) {
      toast.error('Confirm the private-network source to continue')
      return
    }
    replaceConfirm.run(connectMode, () =>
      connect.mutate(
        {
          sourceUrl: parsed.sourceUrl,
          code: parsed.code,
          mode: connectMode,
          stepUpPassword: connectStepUp,
          allowPrivateNetwork: parsed.isPrivate && allowPrivate,
        },
        {
          onSuccess: () => {
            toast.success('Migration started')
            setConnectUrl('')
            setConnectStepUp('')
          },
          onError: (err) =>
            toast.error(errorMessage(err, 'Could not start the migration')),
        },
      ),
    )
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rounded-[4px]">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Send this store</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label>Mode</Label>
            <ModeRadio value={mode} onChange={setMode} idPrefix="send" />
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <Label>Target store</Label>
              <Select
                value={targetKind}
                onValueChange={(v) => setTargetKind(v as MigrationTargetKind)}
              >
                <SelectTrigger
                  className="w-52 rounded-[4px]"
                  aria-label="Target store"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="multi">EcoMate multi-tenant</SelectItem>
                  <SelectItem value="single">EcoMate single store</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Link validity</Label>
              <ValiditySelect
                value={validity}
                onChange={setValidity}
                label="Link validity"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="send-step-up">Your password</Label>
            <Input
              id="send-step-up"
              type="password"
              autoComplete="current-password"
              value={stepUp}
              onChange={(e) => setStepUp(e.target.value)}
              className="rounded-[4px]"
            />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="pre-approve-cutover"
              checked={preApprove}
              onCheckedChange={(v) => setPreApprove(v === true)}
            />
            <Label htmlFor="pre-approve-cutover">
              Pre-approve cutover (no second approval later)
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            While the migration runs, tracking changes adds a small extra load
            to this store. The store stays open the whole time except the
            short cutover.
          </p>
          <Button onClick={handleCreate} disabled={create.isPending}>
            <Plus className="mr-1 h-4 w-4" />
            {create.isPending ? 'Creating...' : 'Create migration link'}
          </Button>

          {created && (
            <div className="space-y-2 rounded-[4px] border bg-muted/50 p-3">
              <p className="text-sm font-medium">
                Copy this link now — it is shown only once
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  readOnly
                  value={created.migration_url}
                  className="min-w-0 flex-1 rounded-[4px] font-mono text-xs"
                  aria-label="Migration URL"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    copyToClipboard(created.migration_url, 'Migration URL')
                  }
                >
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                <span>Signing fingerprint</span>{' '}
                <span className="font-mono" data-no-translate>
                  {created.signing_fingerprint}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                <span>Expires in</span>{' '}
                <span data-no-translate>
                  {formatCountdown(created.expires_at, now)}
                </span>
              </p>
            </div>
          )}

          {offers.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Migration links</p>
              {offers.map((offer) => (
                <OfferRow key={offer.id} offer={offer} now={now} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-[4px]">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Bring a store here</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="connect-url">Migration URL</Label>
            <Input
              id="connect-url"
              value={connectUrl}
              onChange={(e) => setConnectUrl(e.target.value)}
              placeholder="https://source-store.example/migration/claim#code=..."
              className="rounded-[4px] font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label>Mode</Label>
            <ModeRadio
              value={connectMode}
              onChange={setConnectMode}
              idPrefix="connect"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="connect-step-up">Your password</Label>
            <Input
              id="connect-step-up"
              type="password"
              autoComplete="current-password"
              value={connectStepUp}
              onChange={(e) => setConnectStepUp(e.target.value)}
              className="rounded-[4px]"
            />
          </div>
          {parseMigrationUrl(connectUrl)?.isPrivate && (
            <div className="space-y-2 rounded-[4px] border p-3">
              <p className="text-sm text-muted-foreground">
                This link points to a private network address. That can be
                right for a self-hosted store on your own network, but it is
                also how a trick link could reach internal systems — only
                confirm if you created this link yourself.
              </p>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="allow-private-network"
                  checked={allowPrivate}
                  onCheckedChange={(v) => setAllowPrivate(v === true)}
                />
                <Label htmlFor="allow-private-network">
                  This is my own private-network store
                </Label>
              </div>
            </div>
          )}
          <Button onClick={handleConnect} disabled={connect.isPending}>
            <Link2 className="mr-1 h-4 w-4" />
            {connect.isPending ? 'Starting...' : 'Start migration'}
          </Button>
        </CardContent>
      </Card>

      <ReplaceConfirmDialog
        open={replaceConfirm.confirmOpen}
        onOpenChange={replaceConfirm.setConfirmOpen}
        storeName={storeName}
        counts={counts}
        isPending={connect.isPending}
        onConfirm={replaceConfirm.confirm}
      />
    </div>
  )
}
