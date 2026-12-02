import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Effective storefront revalidation secret resolution.
 *
 * Explicit REVALIDATION_SECRET wins. When it is empty and
 * REVALIDATION_SECRET_FILE points at the shared stack volume, the
 * backend generates one strong secret, persists it there, and reuses
 * it on every later boot/redeploy. The storefront reads the same file
 * read-only, so a normal stack redeploy needs no manual secret entry.
 *
 * The file is only auto-created when REVALIDATION_SECRET_FILE is set
 * (docker-compose sets it). Local/dev runs without the shared volume
 * keep the old env-only behavior.
 */

export interface ResolvedRevalidationSecret {
  secret: string | null;
  detail?: string;
}

const MIN_GENERATED_SECRET_LENGTH = 32;

function readStoredSecret(file: string): string | null {
  try {
    const value = fs.readFileSync(file, 'utf8').trim();
    return value.length >= MIN_GENERATED_SECRET_LENGTH ? value : null;
  } catch {
    return null;
  }
}

function writeStoredSecret(file: string, secret: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  // The backend runner is root and the storefront runner is the
  // unprivileged nextjs user. The dedicated volume is mounted only
  // into those two containers, so 0644 is the cross-container read
  // permission; the secret is never exposed to browser code or logs.
  fs.writeFileSync(file, secret, { mode: 0o644 });
  fs.chmodSync(file, 0o644);
}

export function resolveRevalidationSecret(): ResolvedRevalidationSecret {
  const envSecret = process.env['REVALIDATION_SECRET']?.trim();
  if (envSecret) return { secret: envSecret };

  const file = process.env['REVALIDATION_SECRET_FILE']?.trim();
  if (!file) {
    return {
      secret: null,
      detail:
        'Storefront revalidation is not configured — set ' +
        'REVALIDATION_SECRET (same value on the backend and the ' +
        'storefront), or deploy with the shared revalidation secret ' +
        'volume so the stack can generate one. The storefront page ' +
        'cache was NOT revalidated.',
    };
  }

  const existing = readStoredSecret(file);
  if (existing) return { secret: existing };

  try {
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
      fs.writeFileSync(file, generated, { flag: 'wx', mode: 0o644 });
      fs.chmodSync(file, 0o644);
      return { secret: generated };
    } catch (error: any) {
      if (error?.code === 'EEXIST') {
        const raced = readStoredSecret(file);
        if (raced) return { secret: raced };
      }
      // An existing but invalid file is not a usable secret; replace
      // it once so a corrupted volume file cannot disable revalidation
      // forever. A valid stored secret above is never overwritten.
      writeStoredSecret(file, generated);
      return { secret: generated };
    }
  } catch {
    return {
      secret: null,
      detail:
        'Storefront revalidation is not configured — ' +
        'REVALIDATION_SECRET is empty and the generated secret file ' +
        'could not be read or created. Check the shared revalidation ' +
        'secret volume. The storefront page cache was NOT revalidated.',
    };
  }
}
