import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed file delivery keys (Phase 4 M16/P18, adapted from
 * multi-tenant `storage-keys.ts` — tenant/platform scopes removed;
 * EcoMate-Web is single-tenant, storage is client-owned BYO).
 *
 * URL stability contract:
 * - NEW uploads persist the stable delivery URL
 *   `/api/files?key=<url-encoded key>` (both local and R2 drivers).
 *   It never expires and never changes when a folder moves, when the
 *   provider switches local↔R2, or when the R2 public base changes.
 * - LEGACY persisted URLs (`/uploads/<key>`, R2 public-base URLs)
 *   are never rewritten and keep working: /uploads static serving
 *   stays, and `storageKeyFromUrl` resolves every historical form.
 * - Short-lived access (sensitive files, external fetchers) uses a
 *   signed URL: local = HMAC `/api/files?key=…&exp=…&sig=…`,
 *   R2 = SigV4 presigned GET (StorageService.signFileUrl).
 *
 * Delivery rule (`canServeMediaFile`): a valid signature serves any
 * key; ordinary media keys are unguessable capability URLs (UUID
 * filenames, published by the store itself) and serve anonymously;
 * sensitive prefixes (backups/private/courier-settlement) NEVER
 * serve without a valid signature. Denied and missing are both 404.
 */

export const SIGNED_URL_TTL_SECONDS = 900; // 15 min
export const FILES_DELIVERY_PATH = '/api/files';

/** Prefixes that must never be served anonymously. */
export const SENSITIVE_KEY_PREFIXES = [
  'backups/',
  'private-local/',
  'private-r2/',
  'courier-settlement/',
] as const;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PREFIXES.some((p) => key.startsWith(p));
}

export function assertSafeStorageKey(key: string): void {
  if (
    !key ||
    key.includes('\0') ||
    key.includes('\\') ||
    key.startsWith('/') ||
    key.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}

export function isSafeStorageKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  try {
    assertSafeStorageKey(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a persisted URL to its storage key. Handles every form
 * this codebase has minted: `/api/files?key=…` (new stable/signed),
 * `/uploads/<key>` (legacy local), absolute `/uploads/…`, R2
 * public-base and path-style endpoint URLs (legacy R2, needs the
 * configured base/endpoint to recognise — BYO config, never guessed).
 * Returns null for foreign/data URLs and traversal attempts.
 */
export function storageKeyFromUrl(
  url: string,
  opts: {
    r2PublicUrl?: string | null;
    r2Endpoint?: string | null;
    r2Bucket?: string | null;
  } = {},
): { key: string; provider: 'local' | 'r2' | 'unknown' } | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;

  // Reject traversal in the RAW input: `new URL()` collapses `..`.
  const rawPath = trimmed.split(/[?#]/)[0]!;
  if (
    rawPath.split('/').some((part) => {
      let decoded = part;
      try {
        decoded = decodeURIComponent(part);
      } catch {
        /* keep raw */
      }
      return decoded === '.' || decoded === '..';
    })
  ) {
    return null;
  }

  const fromPath = (pathname: string, search?: URLSearchParams) => {
    if (pathname === '/api/files' || pathname.endsWith('/api/files')) {
      const key = search?.get('key');
      return isSafeStorageKey(key)
        ? { key, provider: 'unknown' as const }
        : null;
    }
    if (pathname.startsWith('/uploads/')) {
      let key: string;
      try {
        key = decodeURIComponent(pathname.slice('/uploads/'.length));
      } catch {
        return null;
      }
      return isSafeStorageKey(key)
        ? { key, provider: 'local' as const }
        : null;
    }
    return null;
  };

  if (trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      return fromPath(parsed.pathname, parsed.searchParams);
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(trimmed);
    const local = fromPath(parsed.pathname, parsed.searchParams);
    if (local) return local;
    const origins: Array<{ origin: string; basePath: string; bucket?: string }> =
      [];
    if (opts.r2PublicUrl) {
      try {
        const base = new URL(opts.r2PublicUrl);
        origins.push({
          origin: base.origin,
          basePath: base.pathname.replace(/\/+$/, ''),
        });
      } catch {
        /* malformed legacy base ignored */
      }
    }
    if (opts.r2Endpoint) {
      try {
        origins.push({
          origin: new URL(opts.r2Endpoint).origin,
          basePath: '',
          bucket: opts.r2Bucket ?? undefined,
        });
      } catch {
        /* ignore */
      }
    }
    for (const { origin, basePath, bucket } of origins) {
      if (parsed.origin !== origin) continue;
      if (
        basePath &&
        !(
          parsed.pathname === basePath ||
          parsed.pathname.startsWith(`${basePath}/`)
        )
      ) {
        continue;
      }
      let key: string;
      try {
        key = decodeURIComponent(
          parsed.pathname
            .slice(basePath.length)
            .replace(/^\/+/, '')
            .split(/[?#]/)[0]!,
        );
      } catch {
        return null;
      }
      if (bucket && (key === bucket || key.startsWith(`${bucket}/`))) {
        key = key.slice(bucket.length).replace(/^\/+/, '');
      }
      return isSafeStorageKey(key) ? { key, provider: 'r2' as const } : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Stable delivery URL persisted for a storage key (both drivers). */
export function buildFileUrl(key: string): string {
  assertSafeStorageKey(key);
  return `${FILES_DELIVERY_PATH}?key=${encodeURIComponent(key)}`;
}

/**
 * HMAC signed local URL: HMAC-SHA256(secret, `key\nexp`).
 * Secret chain (StorageService): STORAGE_SIGNING_SECRET ||
 * BACKUP_DOWNLOAD_SECRET || JWT_SECRET — deployment-owned, BYO.
 */
export function signLocalMediaUrl(
  key: string,
  expiresInSeconds: number,
  secret: string,
  nowMs: number = Date.now(),
): string {
  assertSafeStorageKey(key);
  if (!secret) throw new Error('Storage signing secret is not configured');
  const exp = Math.floor(nowMs / 1000) + expiresInSeconds;
  const sig = createHmac('sha256', secret)
    .update(`${key}\n${exp}`)
    .digest('hex');
  return `${FILES_DELIVERY_PATH}?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
}

export function verifyLocalMediaSignature(
  key: string,
  exp: string | number | undefined,
  sig: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!secret || !sig || !exp) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum * 1000 <= nowMs) return false;
  if (!isSafeStorageKey(key)) return false;
  const expected = createHmac('sha256', secret)
    .update(`${key}\n${expNum}`)
    .digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(sig, 'hex');
  } catch {
    return false;
  }
  if (supplied.length !== expected.length) return false;
  return timingSafeEqual(supplied, expected);
}

const EXT_MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
};

export function mimeTypeForKey(key: string): string {
  const idx = key.lastIndexOf('.');
  if (idx < 0) return 'application/octet-stream';
  return EXT_MIME_MAP[key.slice(idx).toLowerCase()] ?? 'application/octet-stream';
}

/** Pure delivery decision for GET /api/files. */
export function canServeMediaFile(input: {
  key: string;
  signatureValid: boolean;
}): boolean {
  if (!isSafeStorageKey(input.key)) return false;
  if (input.signatureValid) return true;
  if (isSensitiveKey(input.key)) return false;
  // Ordinary media: unguessable capability URL the store published.
  return true;
}
