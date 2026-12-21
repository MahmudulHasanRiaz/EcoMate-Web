import { describe, expect, it } from 'vitest'
import { baErrorMessage } from './auth-error'

describe('baErrorMessage', () => {
  it('401 is the only invalid-credentials message', () => {
    expect(
      baErrorMessage(
        { status: 401, message: 'Invalid email or password' },
        'Invalid email or password.',
      ),
    ).toBe('Invalid email or password.')
  })
  it('account lockout is distinct, with minutes', () => {
    expect(
      baErrorMessage(
        { status: 429, code: 'ACCOUNT_LOCKED', retryAfterSeconds: 840 },
        'Invalid email or password.',
      ),
    ).toContain('locked')
    expect(
      baErrorMessage(
        { status: 429, code: 'ACCOUNT_LOCKED', retryAfterSeconds: 840 },
        'x',
      ),
    ).toContain('14 minutes')
  })
  it('rate limit is distinct from wrong password', () => {
    const msg = baErrorMessage(
      { status: 429, code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 900 },
      'Invalid email or password.',
    )
    expect(msg).toContain('Too many')
    expect(msg).not.toContain('Invalid')
  })
})
