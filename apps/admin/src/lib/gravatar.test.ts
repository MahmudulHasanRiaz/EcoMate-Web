import { describe, expect, it } from 'vitest'
import { gravatarUrl } from './gravatar'

describe('gravatarUrl', () => {
  it('hashes the trimmed, lowercased email with SHA-256 and d=404', async () => {
    const url = await gravatarUrl('  MyEmailAddress@example.com ')
    expect(url).toBe(
      `https://www.gravatar.com/avatar/${await sha256('myemailaddress@example.com')}?s=128&d=404`,
    )
    expect(url).toContain('?s=128&d=404')
  })

  it('returns null without a usable email', async () => {
    expect(await gravatarUrl(undefined)).toBeNull()
    expect(await gravatarUrl('')).toBeNull()
    expect(await gravatarUrl('not-an-email')).toBeNull()
  })
})

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
