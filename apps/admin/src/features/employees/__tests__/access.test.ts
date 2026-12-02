import { describe, expect, it } from 'vitest'
import {
  getLinkedAccess,
  getStatusChangeNotice,
  isAccessRemovingStatus,
  isBaUserSelectable,
  activeManagerOptions,
} from '../api'

describe('getLinkedAccess', () => {
  it('maps an active profile to Access active', () => {
    expect(getLinkedAccess('active')).toMatchObject({ state: 'active', label: 'Access active' })
  })

  it('maps any non-active profile status to Access inactive', () => {
    expect(getLinkedAccess('inactive')).toMatchObject({ state: 'inactive', label: 'Access inactive' })
    expect(getLinkedAccess('suspended')).toMatchObject({ state: 'inactive', label: 'Access inactive' })
  })

  it('treats a missing profile as unknown, never inactive', () => {
    expect(getLinkedAccess(null)).toMatchObject({ state: 'unknown', label: 'Access unknown' })
    expect(getLinkedAccess(undefined)).toMatchObject({ state: 'unknown', label: 'Access unknown' })
  })
})

describe('isAccessRemovingStatus', () => {
  it('covers terminated, resigned, inactive and suspended', () => {
    for (const s of ['terminated', 'resigned', 'inactive', 'suspended'] as const) {
      expect(isAccessRemovingStatus(s)).toBe(true)
    }
  })

  it('excludes active and on_leave', () => {
    expect(isAccessRemovingStatus('active')).toBe(false)
    expect(isAccessRemovingStatus('on_leave')).toBe(false)
    expect(isAccessRemovingStatus('')).toBe(false)
    expect(isAccessRemovingStatus(undefined)).toBe(false)
  })
})

describe('getStatusChangeNotice', () => {
  it('returns null when the status is unchanged', () => {
    expect(getStatusChangeNotice('active', 'active')).toBeNull()
    expect(getStatusChangeNotice('terminated', 'terminated')).toBeNull()
  })

  it('warns and requires confirmation when access will be removed', () => {
    for (const next of ['terminated', 'resigned', 'inactive', 'suspended'] as const) {
      const notice = getStatusChangeNotice('active', next)
      expect(notice?.kind).toBe('remove-access')
      expect(notice?.requiresConfirm).toBe(true)
      expect(notice?.message).toContain('removes')
      expect(notice?.message).toContain('history is preserved')
    }
  })

  it('does not re-confirm when access is already removed', () => {
    const notice = getStatusChangeNotice('terminated', 'inactive')
    expect(notice?.kind).toBe('access-stays-removed')
    expect(notice?.requiresConfirm).toBe(false)
  })

  it('uses rehire wording from terminal statuses and asks for a joining date', () => {
    for (const current of ['terminated', 'resigned'] as const) {
      const notice = getStatusChangeNotice(current, 'active')
      expect(notice?.kind).toBe('rehire')
      expect(notice?.message).toContain('joining date')
    }
  })

  it('uses reactivation wording from inactive and suspended', () => {
    for (const current of ['inactive', 'suspended'] as const) {
      const notice = getStatusChangeNotice(current, 'active')
      expect(notice?.kind).toBe('reactivate')
      expect(notice?.message).toContain('restores')
    }
  })

  it('states that on_leave leaves access unchanged', () => {
    const notice = getStatusChangeNotice('active', 'on_leave')
    expect(notice?.kind).toBe('access-unchanged')
    expect(notice?.requiresConfirm).toBe(false)
  })
})

describe('isBaUserSelectable', () => {
  it('allows users with no profile yet and active profiles', () => {
    expect(isBaUserSelectable({})).toBe(true)
    expect(isBaUserSelectable({ profileStatus: null })).toBe(true)
    expect(isBaUserSelectable({ profileStatus: 'active' })).toBe(true)
  })

  it('refuses deactivated users', () => {
    expect(isBaUserSelectable({ profileStatus: 'inactive' })).toBe(false)
    expect(isBaUserSelectable({ profileStatus: 'suspended' })).toBe(false)
  })
})

describe('activeManagerOptions', () => {
  const employees = [
    { id: 'e1', status: 'active' as const },
    { id: 'e2', status: 'terminated' as const },
    { id: 'e3', status: 'on_leave' as const },
    { id: 'e4', status: 'active' as const },
  ]

  it('lists active employees only', () => {
    expect(activeManagerOptions(employees).map((e) => e.id)).toEqual(['e1', 'e4'])
  })

  it('excludes the employee being edited', () => {
    expect(activeManagerOptions(employees, { excludeId: 'e1' }).map((e) => e.id)).toEqual(['e4'])
  })

  it('keeps the current manager selectable even when no longer active', () => {
    expect(activeManagerOptions(employees, { keepId: 'e2' }).map((e) => e.id)).toEqual([
      'e1',
      'e2',
      'e4',
    ])
  })

  it('tolerates a missing list', () => {
    expect(activeManagerOptions(undefined)).toEqual([])
    expect(activeManagerOptions(null)).toEqual([])
  })
})
