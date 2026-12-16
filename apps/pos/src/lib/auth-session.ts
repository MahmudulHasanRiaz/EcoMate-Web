/**
 * Pure POS auth decisions (unit-tested, D7). Kept free of axios/DOM so
 * the login page and the api client share one definition.
 */

export const POS_ROLES = ['cashier', 'admin', 'superadmin'] as const

export function isPosRole(role: string | null | undefined): boolean {
  return !!role && (POS_ROLES as readonly string[]).includes(role)
}

/**
 * Whether a failed response should trigger one session-recovery attempt
 * (BA session revalidation, then legacy refresh during dual-acceptance)
 * before bouncing to /pos/. Never on auth endpoints, never twice.
 */
export function shouldRecoverOn401(
  status: number | undefined,
  url: string | undefined,
  alreadyRetried: boolean,
): boolean {
  if (alreadyRetried) return false
  if (status !== 401 && status !== 403) return false
  const u = url ?? ''
  if (u.includes('/auth/login') || u.includes('/auth/refresh') || u.includes('/auth/login-methods')) {
    return false
  }
  return true
}
