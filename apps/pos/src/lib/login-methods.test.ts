import { describe, expect, it } from 'vitest'
import {
  normaliseLoginMethods,
  normalizeBdPhone,
  enabledSocialProviders,
  availableSignInMethods,
  DEFAULT_LOGIN_METHODS,
} from './login-methods'
import { isPosRole, shouldRecoverOn401 } from './auth-session'

describe('POS login methods', () => {
  it('defaults to password only for the credential form (old backend)', () => {
    expect(normaliseLoginMethods(null)).toEqual(DEFAULT_LOGIN_METHODS)
    expect(availableSignInMethods(normaliseLoginMethods(null))).toEqual(['password'])
  })

  it('offers OTP only when the backend enables it', () => {
    const m = normaliseLoginMethods({ password: true, emailOtp: true, phoneOtp: false })
    expect(availableSignInMethods(m)).toEqual(['password', 'email-otp'])
  })

  it('lockout protection keeps password on when everything is off', () => {
    const m = normaliseLoginMethods({
      password: false, emailOtp: false, phoneOtp: false,
      social: { google: false, github: false, facebook: false },
    })
    expect(m.password).toBe(true)
  })
})

describe('POS auth session decisions', () => {
  it('only cashier/admin/superadmin may use the terminal', () => {
    expect(isPosRole('cashier')).toBe(true)
    expect(isPosRole('admin')).toBe(true)
    expect(isPosRole('superadmin')).toBe(true)
    expect(isPosRole('customer')).toBe(false)
    expect(isPosRole(undefined)).toBe(false)
  })

  it('401/403 recover once, never on auth endpoints or retries', () => {
    expect(shouldRecoverOn401(401, '/pos/orders', false)).toBe(true)
    expect(shouldRecoverOn401(403, '/pos/orders', false)).toBe(true)
    expect(shouldRecoverOn401(401, '/pos/orders', true)).toBe(false)
    expect(shouldRecoverOn401(401, '/auth/login-methods', false)).toBe(false)
    expect(shouldRecoverOn401(500, '/pos/orders', false)).toBe(false)
  })
})


describe('backend payload shape + phone normalization', () => {
  it('social array lists only configured providers; twoFactor field', () => {
    const m = normaliseLoginMethods({
      password: true,
      emailOtp: false,
      phoneOtp: true,
      social: [{ id: 'google', label: 'Google' }],
      twoFactor: true,
    })
    expect(enabledSocialProviders(m)).toEqual(['google'])
    expect(m.twoFactorTotp).toBe(true)
  })
  it('normalizeBdPhone to +880 form', () => {
    expect(normalizeBdPhone('01712345678')).toBe('+8801712345678')
    expect(normalizeBdPhone('8801712345678')).toBe('+8801712345678')
    expect(normalizeBdPhone('+880 1712-345678')).toBe('+8801712345678')
  })
})
