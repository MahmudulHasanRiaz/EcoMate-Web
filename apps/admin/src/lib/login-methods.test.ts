import { describe, expect, it } from 'vitest'
import {
  normaliseLoginMethods,
  normalizeBdPhone,
  availableSignInMethods,
  enabledSocialProviders,
  isLicenceLocked,
  totpSecretFromUri,
  DEFAULT_LOGIN_METHODS,
} from './login-methods'
import { toggleGate } from '@/features/auth-settings/login-methods-card'
import type { LoginMethodsSettings } from '@/features/auth-settings/api'

describe('normaliseLoginMethods', () => {
  it('falls back to password + social on a missing payload (old backend)', () => {
    expect(normaliseLoginMethods(null)).toEqual(DEFAULT_LOGIN_METHODS)
    expect(normaliseLoginMethods(undefined)).toEqual(DEFAULT_LOGIN_METHODS)
    expect(normaliseLoginMethods('nope')).toEqual(DEFAULT_LOGIN_METHODS)
  })

  it('never offers OTP unless the backend explicitly enables it', () => {
    const m = normaliseLoginMethods({ password: true })
    expect(m.emailOtp).toBe(false)
    expect(m.phoneOtp).toBe(false)
    expect(availableSignInMethods(m)).toEqual(['password'])
  })

  it('lockout protection: an all-off payload keeps password on', () => {
    const m = normaliseLoginMethods({
      password: false,
      emailOtp: false,
      phoneOtp: false,
      social: { google: false, github: false, facebook: false },
    })
    expect(m.password).toBe(true)
  })

  it('respects enabled OTP + social selection', () => {
    const m = normaliseLoginMethods({
      password: false,
      emailOtp: true,
      phoneOtp: true,
      social: { google: true, github: false, facebook: false },
      twoFactorTotp: true,
    })
    expect(availableSignInMethods(m)).toEqual(['email-otp', 'phone-otp'])
    expect(enabledSocialProviders(m)).toEqual(['google'])
    expect(m.twoFactorTotp).toBe(true)
  })
})

describe('isLicenceLocked (grandfather)', () => {
  it('never locks before the licence list loads', () => {
    expect(isLicenceLocked([], false, 'two_factor_auth')).toBe(false)
  })
  it('wildcard licence is open', () => {
    expect(isLicenceLocked(['*'], true, 'two_factor_auth')).toBe(false)
  })
  it('grandfathered key present is open, absent is locked', () => {
    expect(isLicenceLocked(['two_factor_auth'], true, 'two_factor_auth')).toBe(false)
    expect(isLicenceLocked(['admin_orders'], true, 'two_factor_auth')).toBe(true)
  })
})

describe('totpSecretFromUri', () => {
  it('extracts the secret for manual entry', () => {
    expect(
      totpSecretFromUri('otpauth://totp/EcoMate:a@b.com?secret=JBSWY3DPEHPK3PXP&issuer=EcoMate'),
    ).toBe('JBSWY3DPEHPK3PXP')
    expect(totpSecretFromUri('not a uri')).toBe('')
  })
})

const baseSettings: LoginMethodsSettings = {
  password: true,
  emailOtp: false,
  phoneOtp: false,
  social: true,
  configured: { smtp: false, sms: false, socialProviders: ['google'] },
  licensed: { twoFactorAuth: true, emailOtpLogin: true, phoneOtpLogin: true },
}

describe('toggleGate (settings)', () => {
  it('blocks email OTP until SMTP is configured', () => {
    expect(toggleGate(baseSettings, 'emailOtp', false).disabled).toBe(true)
    const ready = { ...baseSettings, configured: { ...baseSettings.configured, smtp: true } }
    expect(toggleGate(ready, 'emailOtp', false).disabled).toBe(false)
  })

  it('blocks phone OTP until SMS is configured', () => {
    expect(toggleGate(baseSettings, 'phoneOtp', false).disabled).toBe(true)
  })

  it('lockout protection: last enabled method cannot be turned off', () => {
    const only = { ...baseSettings, social: false }
    expect(toggleGate(only, 'password', false).disabled).toBe(true)
    expect(toggleGate(baseSettings, 'password', false).disabled).toBe(false)
  })

  it('licence-locked micro is disabled regardless of config', () => {
    const ready = { ...baseSettings, configured: { ...baseSettings.configured, smtp: true } }
    expect(toggleGate(ready, 'emailOtp', true)).toEqual({ disabled: true, reason: 'locked' })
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
