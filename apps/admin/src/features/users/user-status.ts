import { hasPermission } from '@/lib/permissions'
import type { BulkUpdateResult } from './api'

/**
 * Pure helpers for normal User Management status actions.
 *
 * Deactivation replaces deletion: an account is never removed from this
 * surface, only switched between `inactive` and `active`. The backend is
 * still the authority on every write — these helpers only stop the UI from
 * offering actions the API will reject, and keep the truthful wording of
 * bulk results in one testable place.
 */

export const USER_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'invited', label: 'Invited' },
  { value: 'suspended', label: 'Suspended' },
] as const

export const USER_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  USER_STATUS_OPTIONS.map((s) => [s.value, s.label])
)

/** Human label for a raw status value; unknown values pass through as-is. */
export function statusLabel(status: string): string {
  return USER_STATUS_LABELS[status] ?? status
}

/** The signed-in user, as far as these gates care (auth-store shape). */
export interface UserActor {
  id?: string
  role?: string
  permissions?: string[]
}

/** Superadmin is always allowed, mirroring the /mon/users/create route gate. */
export function canCreateUsers(actor: UserActor | null | undefined): boolean {
  if (!actor) return false
  if (actor.role === 'superadmin') return true
  return hasPermission(actor.permissions, 'create_users')
}

export function canEditUsers(actor: UserActor | null | undefined): boolean {
  if (!actor) return false
  if (actor.role === 'superadmin') return true
  return hasPermission(actor.permissions, 'edit_users')
}

export interface UserActionTarget {
  id: string
  role: string
}

/**
 * Why Edit is unavailable for this row, or null when it is available.
 * A non-superadmin must never edit a superadmin account.
 */
export function editBlockReason(
  actor: UserActor | null | undefined,
  target: UserActionTarget
): string | null {
  if (target.role === 'superadmin' && actor?.role !== 'superadmin') {
    return 'Only a super admin can edit a super admin account.'
  }
  return null
}

/**
 * Why Deactivate/Reactivate is unavailable for this row, or null when it is
 * available. Nobody deactivates their own account (they would lock
 * themselves out), and only a superadmin changes a superadmin's access.
 */
export function statusChangeBlockReason(
  actor: UserActor | null | undefined,
  target: UserActionTarget
): string | null {
  if (actor?.id && actor.id === target.id) {
    return 'You cannot change your own account access.'
  }
  if (target.role === 'superadmin' && actor?.role !== 'superadmin') {
    return 'Only a super admin can change a super admin account.'
  }
  return null
}

export type BulkToast = { kind: 'success' | 'warning' | 'error'; message: string }

/**
 * Truthful toast for a bulk-update result: the real updated count, and when
 * the backend skipped anyone, how many and why (deduplicated reasons).
 */
export function bulkUpdateToast(result: BulkUpdateResult): BulkToast {
  const updated = result.updated ?? 0
  const skipped = result.skipped ?? []
  const updatedText = `${updated} user${updated === 1 ? '' : 's'} updated`

  if (skipped.length === 0) {
    return { kind: 'success', message: updatedText }
  }

  const reasons = [...new Set(skipped.map((s) => s.reason).filter(Boolean))]
  const skippedText = `Skipped ${skipped.length} user${skipped.length === 1 ? '' : 's'}${reasons.length ? `: ${reasons.join('; ')}` : ''}`

  if (updated === 0) {
    return { kind: 'error', message: `No users updated. ${skippedText}` }
  }
  return { kind: 'warning', message: `${updatedText}. ${skippedText}` }
}
