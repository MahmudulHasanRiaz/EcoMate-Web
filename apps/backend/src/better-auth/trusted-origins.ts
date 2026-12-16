/**
 * Trusted browser origins for Better Auth (CSRF origin check) and CORS.
 *
 * Production topology is multi-origin, NOT same-origin: the storefront
 * lives on the client domain while admin and POS live on its admin./pos.
 * subdomains, and all three call /api/better-auth. Better Auth rejects a
 * sign-in whose Origin is not trusted ("Invalid origin"), so the list
 * must cover every surface of THIS deployment — derived from the
 * operator's own configuration, never hardcoded to one client and never
 * echoing the request origin.
 *
 * Sources, in order:
 *  - BETTER_AUTH_TRUSTED_ORIGINS / CORS_ORIGIN: explicit comma-separated
 *    origin lists (the operator allowlist; MT parity: config allowlist).
 *  - BETTER_AUTH_URL / APP_URL / STOREFRONT_URL: the deployment's own
 *    configured URLs.
 *  - CLIENT_DOMAIN (and the hosts of the URLs above): the standard
 *    surface subdomains admin./pos./www. on the same registrable host.
 * Localhost dev origins are added only outside production.
 */

type Env = Record<string, string | undefined>;

const DEV_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:4000',
];

function addOrigin(out: Set<string>, raw: string | undefined): void {
  if (!raw) return;
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      out.add(url.origin);
    }
  } catch {
    // Malformed config value: ignore it rather than crash auth boot;
    // the remaining configured origins still apply.
  }
}

function addOriginList(out: Set<string>, raw: string | undefined): void {
  if (!raw) return;
  for (const part of raw.split(',')) addOrigin(out, part);
}

/** admin./pos./www. siblings of one of the deployment's own hosts. */
function addSurfaceSiblings(out: Set<string>, host: string): void {
  const bare = host.replace(/^www\./i, '').toLowerCase();
  if (!bare || bare.includes('/') || bare.includes(':')) return;
  const scheme =
    bare === 'localhost' || bare.endsWith('.localhost') ? 'http' : 'https';
  for (const sub of ['', 'www.', 'admin.', 'pos.']) {
    // Never derive admin.admin./pos.pos. when the configured host is
    // already a surface subdomain.
    if (sub && bare.startsWith(sub)) continue;
    out.add(`${scheme}://${sub}${bare}`);
  }
}

export function resolveTrustedOrigins(env: Env = process.env): string[] {
  const out = new Set<string>();

  addOriginList(out, env.BETTER_AUTH_TRUSTED_ORIGINS);
  addOriginList(out, env.CORS_ORIGIN);

  const ownUrls = [env.BETTER_AUTH_URL, env.APP_URL, env.STOREFRONT_URL];
  for (const raw of ownUrls) {
    addOrigin(out, raw);
    if (!raw) continue;
    try {
      addSurfaceSiblings(out, new URL(raw.trim()).hostname);
    } catch {
      // ignored above as well
    }
  }

  const clientDomain = env.CLIENT_DOMAIN?.trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0];
  if (clientDomain) addSurfaceSiblings(out, clientDomain);

  if (env.NODE_ENV !== 'production') {
    for (const origin of DEV_ORIGINS) out.add(origin);
  }

  return [...out];
}
