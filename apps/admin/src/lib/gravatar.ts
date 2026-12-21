/**
 * Gravatar URL for an email, or null when there is no usable email.
 *
 * `d=404` is deliberate: when the address has no Gravatar, the request
 * 404s and Radix Avatar keeps showing the initials fallback instead of
 * Gravatar's generic silhouette. Manual avatar (user-uploaded) always
 * wins over this — callers pass it first.
 */
export async function gravatarUrl(
  email: string | undefined | null,
  size = 128,
): Promise<string | null> {
  const normalized = email?.trim().toLowerCase()
  if (!normalized || !normalized.includes('@')) return null
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(normalized),
  )
  const hash = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=404`
}
