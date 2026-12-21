/**
 * Accurate sign-in error messages (Boss 2026-12-21): a lockout or
 * rate-limit must never read as "wrong password". Backend sends
 * `code` + `retryAfterSeconds` for those; only a genuine credential
 * failure (401) shows the invalid-credentials fallback.
 */
export function baErrorMessage(error: unknown, fallback: string): string {
  const e = error as {
    message?: string
    status?: number
    code?: string
    retryAfterSeconds?: number
  } | null
  const mins = e?.retryAfterSeconds
    ? Math.max(1, Math.ceil(e.retryAfterSeconds / 60))
    : null
  if (e?.code === 'ACCOUNT_LOCKED') {
    if (!mins && e.message) return e.message
    return mins
      ? `Account temporarily locked after too many failed attempts. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`
      : 'Account temporarily locked after too many failed attempts. Please wait and try again.'
  }
  if (e?.status === 429 || e?.code === 'TOO_MANY_ATTEMPTS') {
    if (!mins && e?.message) return e.message
    return mins
      ? `Too many sign-in attempts. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`
      : 'Too many attempts. Please wait and try again.'
  }
  if (e?.status === 401) return fallback
  return e?.message || fallback
}
