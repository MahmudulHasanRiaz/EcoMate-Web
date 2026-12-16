// Password compatibility layer for the full Better Auth migration
// (Phase 3, expand phase — PLAN.md §2, decision D1).
//
// Legacy passwords are bcryptjs hashes (cost 12) in UserProfile.password;
// Better Auth's default is scrypt (`salt:hash`, 32 hex + ':' + 128 hex).
// Existing users must keep logging in with their OLD passwords, so the BA
// `emailAndPassword.password.verify` hook dispatches on the stored
// string's shape:
//   - bcrypt-shaped  -> bcryptjs.compare (the exact legacy library)
//   - scrypt-shaped  -> Better Auth verifyPassword
//   - anything else  -> false (unknown/corrupt; recovery is the
//                       password-reset flow — never guess plaintext)
//
// `hash` stays BA scrypt, so every NEW password (sign-up, reset, change)
// is scrypt from day one. After a successful legacy (bcrypt) verify the
// stored credential hash is transparently re-hashed to scrypt with a
// conditional update (`WHERE password = <old hash>`), so a concurrent
// login/password-change can never be clobbered. The re-hash is
// best-effort: its failure is logged (no password material) and NEVER
// fails the login — sign-in must not depend on bookkeeping writes
// (PLAN.md §1.4). It runs inside `verify` because that hook is the only
// place the plaintext and the old hash meet; the session-creation hook
// never sees the plaintext. The legacy UserProfile.password column is
// deliberately NOT touched here — keeping it is what makes rollback to
// the legacy login possible during the dual-acceptance window (§1.3).
import * as bcrypt from 'bcryptjs';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { baPrisma } from './prisma';
import { normalizePhone } from '../common/utils/phone-utils';

export const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$/;
export const BA_SCRYPT_HASH_RE = /^[0-9a-f]{32}:[0-9a-f]{128}$/;

export type HashFormat = 'bcrypt' | 'ba-scrypt' | 'unknown' | 'empty';

export function classifyHash(hash: string | null | undefined): HashFormat {
  if (!hash) return 'empty';
  if (BCRYPT_HASH_RE.test(hash)) return 'bcrypt';
  if (BA_SCRYPT_HASH_RE.test(hash)) return 'ba-scrypt';
  return 'unknown';
}

/** Credential account rows: BA-native 'credential' + pre-Phase-3 'email'. */
export const CREDENTIAL_PROVIDER_IDS = ['credential', 'email'] as const;

export interface PasswordCompatDeps {
  bcryptCompare: (password: string, hash: string) => Promise<boolean>;
  baVerify: (data: { password: string; hash: string }) => Promise<boolean>;
  baHash: (password: string) => Promise<string>;
  /**
   * Conditional re-hash write: overwrite the credential hash only while
   * it still equals `oldHash`. Returns the number of rows updated.
   */
  conditionalRehash: (oldHash: string, newHash: string) => Promise<number>;
  log?: (message: string) => void;
  logError?: (message: string, err: unknown) => void;
}

export function createPasswordCompat(deps: PasswordCompatDeps) {
  const log = deps.log ?? ((m: string) => console.log(m));
  const logError =
    deps.logError ??
    ((m: string, err: unknown) => console.error(m, err));

  async function verify(data: {
    password: string;
    hash: string;
  }): Promise<boolean> {
    const format = classifyHash(data.hash);
    try {
      if (format === 'bcrypt') {
        const ok = await deps.bcryptCompare(data.password, data.hash);
        if (ok) {
          // Transparent re-hash to BA scrypt. Best-effort by contract:
          // any failure leaves the bcrypt hash in place and the login
          // still succeeds; migration retries on the next login.
          try {
            const newHash = await deps.baHash(data.password);
            const updated = await deps.conditionalRehash(data.hash, newHash);
            if (updated > 0) {
              log(
                `[BA] legacy bcrypt credential re-hashed to scrypt (${updated} row(s))`,
              );
            }
          } catch (err) {
            logError(
              '[BA] credential re-hash failed; login unaffected, will retry next login',
              err,
            );
          }
        }
        return ok;
      }
      if (format === 'ba-scrypt') {
        return await deps.baVerify(data);
      }
      // Unknown/corrupt/empty: generic false, no throw, no guessing.
      return false;
    } catch {
      // A verifier throwing (malformed hash internals etc.) must surface
      // as a failed login, never as a 500 that leaks which branch ran.
      return false;
    }
  }

  async function hash(password: string): Promise<string> {
    return deps.baHash(password);
  }

  return { verify, hash };
}

export const passwordCompat = createPasswordCompat({
  bcryptCompare: (password, hash) => bcrypt.compare(password, hash),
  baVerify: (data) => verifyPassword(data),
  baHash: (password) => hashPassword(password),
  conditionalRehash: async (oldHash, newHash) => {
    const result = await baPrisma.betterAuthAccount.updateMany({
      where: {
        providerId: { in: [...CREDENTIAL_PROVIDER_IDS] },
        password: oldHash,
      },
      data: { password: newHash },
    });
    return result.count;
  },
});

// ---------------------------------------------------------------------------
// Failed-login lockout (PLAN.md §5, decision D5): 4 failed attempts ->
// 15-minute lockout, kept on the legacy UserProfile fields
// (failedLoginAttempts / lockoutUntil) so the legacy JWT path and the BA
// path share ONE counter during the dual-acceptance window — alternating
// endpoints must not reset the budget.
//
// Head 3c8f3776 legacy locked on the 4th failure, and multi-tenant
// EcoMate locks on the 4th too (AUTH_LOCKOUT_MAX_ATTEMPTS=4) — Phase 3
// keeps 4 (Boss D5: keep existing). AuthService.login uses this helper
// too, so legacy and BA share one counter and one threshold.
// ---------------------------------------------------------------------------

export const LOCKOUT_MAX_FAILURES = 4;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface LockoutProfileStore {
  findByEmail(email: string): Promise<{
    id: string;
    failedLoginAttempts: number;
    lockoutUntil: Date | null;
  } | null>;
  findByPhone?(phoneNumber: string): Promise<{
    id: string;
    failedLoginAttempts: number;
    lockoutUntil: Date | null;
  } | null>;
  /** Atomic increment guarded so concurrent failures cannot overshoot. */
  incrementFailures(
    id: string,
    lockoutUntil: Date | null,
  ): Promise<{ count: number }>;
  resetFailures(id: string): Promise<void>;
}

export function isLockedOut(
  profile: { lockoutUntil: Date | null } | null | undefined,
  now: Date = new Date(),
): boolean {
  return !!profile?.lockoutUntil && profile.lockoutUntil > now;
}

/**
 * Record one failed password attempt. Returns true when this failure
 * tripped (or the account is already under) the lockout.
 */
export async function recordFailedLogin(
  store: LockoutProfileStore,
  identifier: { email?: string; phoneNumber?: string },
  now: Date = new Date(),
): Promise<boolean> {
  const profile = identifier.email
    ? await store.findByEmail(identifier.email)
    : identifier.phoneNumber && store.findByPhone
      ? await store.findByPhone(identifier.phoneNumber)
      : null;
  if (!profile) return false;
  if (isLockedOut(profile, now)) return true;

  // Expired lockout: the counter still sits at the cap. Reset it so
  // this failure counts as 1 of a fresh budget — otherwise the guarded
  // increment (lt: cap) no-ops and the user is told "locked" forever
  // with a stale lockoutUntil (the head legacy bug WS-A found).
  let attempts = profile.failedLoginAttempts;
  if (profile.lockoutUntil && profile.lockoutUntil <= now && attempts > 0) {
    await store.resetFailures(profile.id);
    attempts = 0;
  }

  const nextCount = attempts + 1;
  const trips = nextCount >= LOCKOUT_MAX_FAILURES;
  const result = await store.incrementFailures(
    profile.id,
    trips ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null,
  );
  // count 0 = a concurrent failure already reached the cap and locked.
  return trips || result.count === 0;
}

export async function recordSuccessfulLogin(
  store: LockoutProfileStore,
  identifier: { email?: string; phoneNumber?: string },
): Promise<void> {
  const profile = identifier.email
    ? await store.findByEmail(identifier.email)
    : identifier.phoneNumber && store.findByPhone
      ? await store.findByPhone(identifier.phoneNumber)
      : null;
  if (profile && (profile.failedLoginAttempts > 0 || profile.lockoutUntil)) {
    await store.resetFailures(profile.id);
  }
}

/** Prisma-backed store over the shared BA client (same database). */
export function baLockoutStore(): LockoutProfileStore {
  const select = {
    id: true,
    failedLoginAttempts: true,
    lockoutUntil: true,
  } as const;
  return {
    findByEmail: (email) =>
      baPrisma.userProfile.findUnique({ where: { email }, select }),
    // Profiles store the normalizePhone form ('+8801…'); the sign-in
    // body may carry any BD form, so normalize before lookup.
    findByPhone: (phoneNumber) =>
      baPrisma.userProfile.findFirst({
        where: { phoneNumber: normalizePhone(phoneNumber) ?? phoneNumber },
        select,
      }),
    incrementFailures: (id, lockoutUntil) =>
      baPrisma.userProfile.updateMany({
        where: { id, failedLoginAttempts: { lt: LOCKOUT_MAX_FAILURES } },
        data: {
          failedLoginAttempts: { increment: 1 },
          ...(lockoutUntil ? { lockoutUntil } : {}),
        },
      }),
    resetFailures: async (id) => {
      await baPrisma.userProfile.update({
        where: { id },
        data: { failedLoginAttempts: 0, lockoutUntil: null },
      });
    },
  };
}
