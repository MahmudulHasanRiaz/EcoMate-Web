import { describe, it, expect } from 'vitest'
import {
  getProviderRedirectUri,
  getProviderStatus,
} from '../redirect-uri'

describe('getProviderRedirectUri', () => {
  it('points at the Better Auth callback for each provider', () => {
    for (const provider of ['google', 'github', 'facebook'] as const) {
      expect(getProviderRedirectUri(provider)).toContain(
        `/api/better-auth/callback/${provider}`,
      )
    }
  })

  it('never uses the old dead /api/auth/callback path', () => {
    for (const provider of ['google', 'github', 'facebook'] as const) {
      expect(getProviderRedirectUri(provider)).not.toContain(
        '/api/auth/callback',
      )
    }
  })

  it('has no trailing slash before the callback path', () => {
    expect(getProviderRedirectUri('google')).not.toContain('//api/')
  })
})

describe('getProviderStatus', () => {
  it('is disabled when the provider is switched off', () => {
    expect(getProviderStatus(false, 'id', 'secret')).toBe('disabled')
  })

  it('is enabled when switched on with both credentials', () => {
    expect(getProviderStatus(true, 'id', 'secret')).toBe('enabled')
  })

  it('is missing-credentials when switched on without a client ID', () => {
    expect(getProviderStatus(true, '', 'secret')).toBe('missing-credentials')
    expect(getProviderStatus(true, undefined, 'secret')).toBe(
      'missing-credentials',
    )
  })

  it('is missing-credentials when switched on without a client secret', () => {
    expect(getProviderStatus(true, 'id', '')).toBe('missing-credentials')
    expect(getProviderStatus(true, 'id', null)).toBe('missing-credentials')
  })

  it('treats whitespace-only credentials as missing', () => {
    expect(getProviderStatus(true, '   ', 'secret')).toBe(
      'missing-credentials',
    )
  })
})
