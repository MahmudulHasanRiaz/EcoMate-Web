import { describe, expect, it } from 'vitest'
import {
  bulkUpdateToast,
  canCreateUsers,
  canEditUsers,
  editBlockReason,
  statusChangeBlockReason,
  statusLabel,
} from '../user-status'

describe('user permission gates', () => {
  it('denies by default when there is no signed-in user', () => {
    expect(canCreateUsers(null)).toBe(false)
    expect(canEditUsers(undefined)).toBe(false)
  })

  it('requires create_users / edit_users for non-superadmins', () => {
    const employee = { id: 'u1', role: 'employee', permissions: ['view_users'] }
    expect(canCreateUsers(employee)).toBe(false)
    expect(canEditUsers(employee)).toBe(false)

    expect(canCreateUsers({ ...employee, permissions: ['create_users'] })).toBe(true)
    expect(canEditUsers({ ...employee, permissions: ['edit_users'] })).toBe(true)
  })

  it('always allows superadmin, mirroring the create route gate', () => {
    const superadmin = { id: 'root', role: 'superadmin', permissions: [] }
    expect(canCreateUsers(superadmin)).toBe(true)
    expect(canEditUsers(superadmin)).toBe(true)
  })
})

describe('row action block reasons', () => {
  const admin = { id: 'admin-1', role: 'admin', permissions: ['edit_users'] }
  const superadmin = { id: 'root', role: 'superadmin', permissions: [] }

  it('blocks changing your own account access', () => {
    expect(statusChangeBlockReason(admin, { id: 'admin-1', role: 'admin' })).toMatch(
      /your own account/
    )
  })

  it('blocks non-superadmins from editing or changing a superadmin', () => {
    const target = { id: 'root', role: 'superadmin' }
    expect(editBlockReason(admin, target)).toMatch(/super admin/)
    expect(statusChangeBlockReason(admin, target)).toMatch(/super admin/)
  })

  it('allows a superadmin to act on another superadmin', () => {
    const target = { id: 'root-2', role: 'superadmin' }
    expect(editBlockReason(superadmin, target)).toBeNull()
    expect(statusChangeBlockReason(superadmin, target)).toBeNull()
  })

  it('allows ordinary edits and status changes', () => {
    const target = { id: 'u2', role: 'employee' }
    expect(editBlockReason(admin, target)).toBeNull()
    expect(statusChangeBlockReason(admin, target)).toBeNull()
  })
})

describe('bulkUpdateToast', () => {
  it('reports a clean success with the real updated count', () => {
    expect(
      bulkUpdateToast({ message: 'ok', updated: 3, skipped: [] })
    ).toEqual({ kind: 'success', message: '3 users updated' })
  })

  it('reports partial success with skipped count and reasons', () => {
    const toast = bulkUpdateToast({
      message: 'ok',
      updated: 1,
      skipped: [
        { id: 'a', reason: 'Cannot deactivate your own account' },
        { id: 'b', reason: 'Cannot deactivate your own account' },
      ],
    })
    expect(toast.kind).toBe('warning')
    expect(toast.message).toContain('1 user updated')
    expect(toast.message).toContain('Skipped 2 users')
    // Reasons are deduplicated.
    expect(toast.message.match(/Cannot deactivate/g)).toHaveLength(1)
  })

  it('reports total failure when nothing was updated', () => {
    const toast = bulkUpdateToast({
      message: 'ok',
      updated: 0,
      skipped: [{ id: 'a', reason: 'Super admin accounts are protected' }],
    })
    expect(toast.kind).toBe('error')
    expect(toast.message).toContain('No users updated')
    expect(toast.message).toContain('Super admin accounts are protected')
  })
})

describe('statusLabel', () => {
  it('maps raw statuses to human labels', () => {
    expect(statusLabel('active')).toBe('Active')
    expect(statusLabel('inactive')).toBe('Inactive')
    expect(statusLabel('invited')).toBe('Invited')
    expect(statusLabel('suspended')).toBe('Suspended')
  })
})
