/**
 * OAuth Settings helpers (pure, unit-tested).
 *
 * Redirect URI — the value that was wrong before: the page showed
 * `${window.location.origin}/api/auth/callback`, a single shared URI
 * that no handler serves. Better Auth builds the provider callback as
 * `{BETTER_AUTH_URL}{basePath}/callback/{provider}` (basePath is
 * `/api/better-auth` in apps/backend/src/better-auth/auth.config.ts),
 * so the URI a superadmin must register with each provider is
 * per-provider and rooted at the Better Auth base URL — the same
 * `VITE_BETTER_AUTH_URL` the admin Better Auth client
 * (apps/admin/src/lib/better-auth-client.ts) already uses, falling
 * back to this page's origin when it is unset (same-origin dev).
 */

export type SocialProviderId = 'google' | 'github' | 'facebook';

export function getBetterAuthBaseUrl(): string {
  return (
    import.meta.env.VITE_BETTER_AUTH_URL || window.location.origin
  ).replace(/\/$/, '');
}

export function getProviderRedirectUri(provider: SocialProviderId): string {
  return `${getBetterAuthBaseUrl()}/api/better-auth/callback/${provider}`;
}

export type ProviderStatus = 'disabled' | 'enabled' | 'missing-credentials';

/**
 * The saved state of one provider, from the server values (what Better
 * Auth actually reads — unsaved typing does not count yet).
 */
export function getProviderStatus(
  isEnabled: boolean,
  clientId: string | null | undefined,
  clientSecret: string | null | undefined,
): ProviderStatus {
  if (!isEnabled) return 'disabled';
  if (!clientId?.trim() || !clientSecret?.trim()) return 'missing-credentials';
  return 'enabled';
}
