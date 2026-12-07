// Resolves the social (OAuth) providers Better Auth actually signs in with,
// from the same Admin Settings rows the OAuth Settings page edits — plus the
// pre-existing AUTH_* env vars as fallback.
//
// The defect this fixes: apps/backend/src/better-auth/auth.config.ts read
// ONLY AUTH_* env vars, so a provider enabled + credentialed in Admin
// Settings could never complete sign-in (Better Auth was handed empty
// credentials for it). The storefront widget and the Better Auth handler
// both read through this module, so the two can never disagree about which
// providers exist.
//
// Precedence (one rule, no silent mixing):
// - A Settings row exists for the provider -> the row is authoritative.
//   Enabled + both decrypted credentials present -> active (source
//   'settings'). Disabled, or enabled-but-incomplete -> INACTIVE, even
//   when env credentials exist. An enabled-but-incomplete row is a
//   misconfiguration the Settings page already badges as "Missing
//   credentials"; silently falling back to env would make that badge lie.
// - No Settings row -> the pre-existing env behaviour: active iff both
//   AUTH_<PROVIDER>_ID and AUTH_<PROVIDER>_SECRET are set (source 'env').
//   Env-only deployments keep working exactly as before.
// - Anything else (unknown providerName rows, empty values) is ignored.
//
// The public `GET /auth/providers` endpoint returns only the resolved
// provider ids + labels from here — never credentials, never the source.
import { createHash } from 'crypto';
import { baPrisma } from './prisma';
import { decryptAuthSecret } from '../auth-settings/crypto';

export type SocialProviderId = 'google' | 'github' | 'facebook';

export const SOCIAL_PROVIDER_IDS: readonly SocialProviderId[] = [
  'google',
  'github',
  'facebook',
];

export const SOCIAL_PROVIDER_LABELS: Record<SocialProviderId, string> = {
  google: 'Google',
  github: 'GitHub',
  facebook: 'Facebook',
};

export interface ResolvedSocialProvider {
  id: SocialProviderId;
  clientId: string;
  clientSecret: string;
  /** Where the credentials came from — 'settings' (Admin Settings row) or 'env'. */
  source: 'settings' | 'env';
}

export interface StoredAuthSettingRow {
  providerName: string;
  isEnabled: boolean;
  clientId: string | null;
  clientSecret: string | null;
}

const ENV_CREDENTIALS: Record<
  SocialProviderId,
  { idEnv: string; secretEnv: string }
> = {
  google: { idEnv: 'AUTH_GOOGLE_ID', secretEnv: 'AUTH_GOOGLE_SECRET' },
  github: { idEnv: 'AUTH_GITHUB_ID', secretEnv: 'AUTH_GITHUB_SECRET' },
  facebook: { idEnv: 'AUTH_FACEBOOK_ID', secretEnv: 'AUTH_FACEBOOK_SECRET' },
};

/** Pure precedence rule — unit-tested without a database. */
export function resolveSocialProvidersFromRows(
  rows: StoredAuthSettingRow[],
  env: NodeJS.ProcessEnv = process.env,
): ResolvedSocialProvider[] {
  const out: ResolvedSocialProvider[] = [];
  for (const id of SOCIAL_PROVIDER_IDS) {
    const row = rows.find((r) => r.providerName === id);
    if (row) {
      if (!row.isEnabled) continue;
      const clientId = decryptAuthSecret(row.clientId ?? '');
      const clientSecret = decryptAuthSecret(row.clientSecret ?? '');
      if (!clientId || !clientSecret) continue;
      out.push({ id, clientId, clientSecret, source: 'settings' });
      continue;
    }
    const clientId = env[ENV_CREDENTIALS[id].idEnv] ?? '';
    const clientSecret = env[ENV_CREDENTIALS[id].secretEnv] ?? '';
    if (!clientId || !clientSecret) continue;
    out.push({ id, clientId, clientSecret, source: 'env' });
  }
  return out;
}

async function loadStoredRows(): Promise<StoredAuthSettingRow[]> {
  try {
    const rows = await baPrisma.authSettings.findMany({
      select: {
        providerName: true,
        isEnabled: true,
        clientId: true,
        clientSecret: true,
      },
    });
    return (rows ?? []) as StoredAuthSettingRow[];
  } catch {
    // A database failure must never take down the auth handler: callers
    // fall back to env credentials (or an empty provider list).
    return [];
  }
}

function fingerprintFor(rows: StoredAuthSettingRow[]): string {
  const sorted = [...rows].sort((a, b) =>
    a.providerName.localeCompare(b.providerName),
  );
  // Env vars are process-static, but include their presence so a test (or
  // a future reload) that changes them also invalidates the cache. Only
  // presence is hashed — never a secret value.
  const envPresence = SOCIAL_PROVIDER_IDS.map((id) =>
    process.env[ENV_CREDENTIALS[id].idEnv] ? '1' : '0',
  ).join('');
  return createHash('sha256')
    .update(JSON.stringify(sorted) + '|' + envPresence)
    .digest('hex');
}

export async function resolveSocialProviders(): Promise<{
  providers: ResolvedSocialProvider[];
  fingerprint: string;
}> {
  const rows = await loadStoredRows();
  return {
    providers: resolveSocialProvidersFromRows(rows),
    fingerprint: fingerprintFor(rows),
  };
}
