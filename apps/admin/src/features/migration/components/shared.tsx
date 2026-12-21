import { useState, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { MigrationJob, MigrationMode } from '../types'

export function errorMessage(err: unknown, fallback: string): string {
  const data = (
    err as {
      response?: {
        data?: {
          message?: unknown
          code?: unknown
          error?: { code?: unknown; message?: unknown }
        }
      }
    }
  )?.response?.data
  const code = data?.error?.code ?? data?.code
  if (typeof code === 'string' && MIGRATION_ERROR_TEXT[code]) {
    return MIGRATION_ERROR_TEXT[code]
  }
  const message = data?.error?.message ?? data?.message
  return typeof message === 'string' && message ? message : fallback
}

export function jobErrorText(job: MigrationJob): string | null {
  if (!job.error) return null
  if (typeof job.error === 'string') return job.error
  return job.error.message ?? null
}

const STATUS_LABEL: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  failed: 'Failed',
  rolled_back: 'Rolled back',
  cancelled: 'Cancelled',
  active: 'Active',
  used: 'Used',
  revoked: 'Revoked',
  expired: 'Expired',
  verified: 'Verified',
  needs_action: 'Needs action',
  not_applicable: 'Not applicable',
  dismissed: 'Dismissed',
  done: 'Done',
}

export function StatusBadge({ status }: { status: string }) {
  const variant =
    status === 'completed' || status === 'active' || status === 'verified' || status === 'done'
      ? 'success'
      : status === 'failed' || status === 'revoked' || status === 'expired'
        ? 'danger'
        : status === 'running'
          ? 'info'
          : status === 'paused' || status === 'rolled_back' || status === 'needs_action'
            ? 'warning'
            : 'secondary'
  return <Badge variant={variant}>{STATUS_LABEL[status] ?? status}</Badge>
}

export function ProgressBar({ percent }: { percent: number }) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)))
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-[4px] bg-muted"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-[4px] bg-primary transition-all"
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}

export function ModeRadio({
  value,
  onChange,
  idPrefix,
}: {
  value: MigrationMode
  onChange: (mode: MigrationMode) => void
  idPrefix: string
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(v as MigrationMode)}
      className="flex flex-wrap gap-4"
    >
      <div className="flex items-center gap-2">
        <RadioGroupItem value="replace" id={`${idPrefix}-replace`} />
        <Label htmlFor={`${idPrefix}-replace`}>Replace</Label>
      </div>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="merge" id={`${idPrefix}-merge`} />
        <Label htmlFor={`${idPrefix}-merge`}>Merge</Label>
      </div>
    </RadioGroup>
  )
}

/** Destructive confirmation (Replace import / revoke / rollback). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  isPending,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  isPending?: boolean
  onConfirm: () => void
  children?: ReactNode
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="rounded-[6px]">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={isPending}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Replace-mode gate: merge runs straight through, replace confirms. */
export function useReplaceConfirm() {
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(
    null,
  )
  return {
    confirmOpen: pendingAction !== null,
    setConfirmOpen: (open: boolean) => {
      if (!open) setPendingAction(null)
    },
    run: (mode: MigrationMode, action: () => void) => {
      if (mode === 'replace') setPendingAction(() => action)
      else action()
    },
    confirm: () => {
      pendingAction?.()
      setPendingAction(null)
    },
  }
}

/** Plain language for spec §16 codes; backend message is the fallback. */
export const MIGRATION_ERROR_TEXT: Record<string, string> = {
  MIG_E_FLAG_LOCKED: 'Migration is not unlocked for this store',
  MIG_E_FORBIDDEN_ROLE:
    'Only the Super Admin can do this — check your password and try again',
  MIG_E_CODE_INVALID: 'This migration code is not valid',
  MIG_E_CODE_EXPIRED: 'This migration link has expired — create a new one',
  MIG_E_ALREADY_CLAIMED:
    'This link was already used by another store — create a new one',
  MIG_E_SESSION_REVOKED: 'This migration link was revoked',
  MIG_E_SESSION_STATE: 'This step is not available right now',
  MIG_E_SCHEMA_INCOMPATIBLE:
    'The two stores are on incompatible versions — update both and try again',
  MIG_E_SIGNATURE_INVALID:
    'This package failed its signature check — do not use it',
  MIG_E_PASSPHRASE_INVALID: 'The passphrase is wrong — check and try again',
  MIG_E_CHUNK_CONFLICT:
    'The uploaded file changed during upload — upload it again',
  MIG_E_FRAME_CORRUPT: 'A part of the transfer was damaged — resume to retry',
  MIG_E_SECRET_UNREADABLE:
    'A saved secret could not be read on the source store — fix it there first',
  MIG_E_UNSAFE_PATH: 'This package contains an unsafe file path — rejected',
  MIG_E_VERIFY_MISMATCH:
    'Verification did not match — the store was not activated',
  MIG_E_CUTOVER_TIMEOUT:
    'Cutover took too long — the source store is open again, try cutover again',
  MIG_E_SOURCE_UNREACHABLE: 'The source store could not be reached',
  MIG_E_RATE_LIMITED: 'Too many attempts — wait a little and try again',
}

export const MIGRATION_WARNING_TEXT: Record<string, string> = {
  MIG_W_MEDIA_MISSING:
    'Some media files are missing on the source — those images will not move',
  MIG_W_NO_PK_TABLE:
    'Some tables cannot track live changes — they move in the snapshot only',
}

export function warningText(
  warning: string | { code: string; message?: string },
): string {
  const code = typeof warning === 'string' ? warning : warning.code
  return (
    MIGRATION_WARNING_TEXT[code] ??
    (typeof warning === 'object' ? warning.message : undefined) ??
    code
  )
}

export function CountsChips({ counts }: { counts: Record<string, number> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(counts).map(([key, value]) => (
        <span key={key} className="rounded-[4px] bg-muted px-2 py-1 text-xs">
          <span data-no-translate>{key}</span>{' '}
          <span data-no-translate>{value}</span>
        </span>
      ))}
    </div>
  )
}

/**
 * Replace confirmation (spec §11.1): type the target store name, with
 * the row counts that will be destroyed stated on the same screen.
 */
export function ReplaceConfirmDialog({
  open,
  onOpenChange,
  storeName,
  counts,
  isPending,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  storeName?: string
  counts?: Record<string, number>
  isPending?: boolean
  onConfirm: () => void
}) {
  const [typed, setTyped] = useState('')
  const expected = storeName?.trim() ? storeName.trim() : 'REPLACE'
  const matches = typed.trim() === expected
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setTyped('')
        onOpenChange(v)
      }}
      title="Replace this store?"
      description="Replace removes the current data in this store and puts the source data in its place. A snapshot is taken first so you can roll back."
      confirmLabel="Replace and start"
      isPending={isPending || !matches}
      onConfirm={() => {
        setTyped('')
        onConfirm()
      }}
    >
      <div className="space-y-3">
        {counts && Object.keys(counts).length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-medium">
              This data in this store will be removed
            </p>
            <CountsChips counts={counts} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="replace-typed-confirm">
            {storeName ? 'Type the store name to confirm' : 'Type REPLACE to confirm'}
          </Label>
          {storeName && (
            <p className="text-sm font-medium" data-no-translate>
              {storeName}
            </p>
          )}
          <Input
            id="replace-typed-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="rounded-[4px]"
            autoComplete="off"
          />
        </div>
      </div>
    </ConfirmDialog>
  )
}
