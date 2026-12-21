import { describe, expect, it } from 'vitest'
import { canAccessLicense } from './license-access'

describe('canAccessLicense', () => {
  it('admin and superadmin roles see License & Plan', () => {
    expect(canAccessLicense('admin', [])).toBe(true)
    expect(canAccessLicense('superadmin', [])).toBe(true)
    expect(canAccessLicense('super_admin', [])).toBe(true)
  })

  it('staff/manager without the preset grant do not', () => {
    expect(canAccessLicense('manager', [])).toBe(false)
    expect(canAccessLicense('employee', ['view_orders'])).toBe(false)
    expect(canAccessLicense(undefined, undefined)).toBe(false)
  })

  it('HR access preset grant manage_license opens it for a manager', () => {
    expect(canAccessLicense('manager', ['manage_license'])).toBe(true)
    expect(canAccessLicense('employee', ['*'])).toBe(true)
  })
})
