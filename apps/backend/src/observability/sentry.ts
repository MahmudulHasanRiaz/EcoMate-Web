import * as Sentry from '@sentry/node';

/**
 * Sentry error tracking — config-gated (Phase 0, Q7).
 *
 * The feature is always in code but inert until the client configures it:
 * with SENTRY_DSN unset, empty, or a placeholder value, initSentry() is a
 * no-op and captureError() is a safe no-op. A malformed DSN must never
 * crash boot — init failures are swallowed and reported as "disabled".
 * No DSN is shipped with the product; each deployment brings its own.
 */
export function resolveSentryDsn(raw?: string): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!value) return undefined;
  if (value.includes('placeholder')) return undefined;
  // The documented example DSN from Sentry's own docs — never a real project.
  if (value === 'https://public@o0.ingest.sentry.io/0') return undefined;
  return value;
}

/** Initialise Sentry when a real DSN is configured. Returns true if enabled. */
export function initSentry(service = 'ecomate-web-backend'): boolean {
  const dsn = resolveSentryDsn(process.env.SENTRY_DSN);
  if (!dsn) return false;
  try {
    Sentry.init({
      dsn,
      environment:
        process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
      serverName: service,
      release: process.env.SENTRY_RELEASE || undefined,
      // Error tracking only; tracing stays off (cost + overhead).
      tracesSampleRate: 0,
    });
    return true;
  } catch {
    // A bad DSN disables reporting; it must never block boot.
    return false;
  }
}

/** Capture an error when Sentry is enabled; a no-op otherwise. Never throws. */
export function captureError(error: unknown): void {
  try {
    Sentry.captureException(error);
  } catch {
    // Error reporting must never break the request it reports on.
  }
}
