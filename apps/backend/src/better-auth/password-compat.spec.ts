import * as bcrypt from 'bcryptjs';
import {
  classifyHash,
  createPasswordCompat,
  isLockedOut,
  recordFailedLogin,
  recordSuccessfulLogin,
  LOCKOUT_MAX_FAILURES,
  type LockoutProfileStore,
} from './password-compat';

// Freshly generated fixture hashes of known test passwords only —
// never real user passwords or production hashes (PLAN.md §8).
const BCRYPT_HASH = bcrypt.hashSync('Test-Legacy-123!', 12);
const SCRYPT_HASH = `${'a'.repeat(32)}:${'b'.repeat(128)}`;

function makeCompat(overrides: Partial<Parameters<typeof createPasswordCompat>[0]> = {}) {
  const deps = {
    bcryptCompare: jest.fn((password: string, hash: string) =>
      bcrypt.compare(password, hash),
    ),
    baVerify: jest.fn(async ({ password }: { password: string }) =>
      password === 'Test-BA-123!',
    ),
    baHash: jest.fn(async () => SCRYPT_HASH),
    conditionalRehash: jest.fn(async () => 1),
    log: jest.fn(),
    logError: jest.fn(),
    ...overrides,
  };
  return { deps, compat: createPasswordCompat(deps) };
}

describe('classifyHash', () => {
  it('classifies bcrypt variants, BA scrypt, unknown and empty', () => {
    expect(classifyHash(BCRYPT_HASH)).toBe('bcrypt');
    expect(classifyHash('$2a$12$' + 'x'.repeat(53))).toBe('bcrypt');
    expect(classifyHash('$2y$10$' + 'x'.repeat(53))).toBe('bcrypt');
    expect(classifyHash(SCRYPT_HASH)).toBe('ba-scrypt');
    expect(classifyHash('not-a-hash')).toBe('unknown');
    expect(classifyHash('')).toBe('empty');
    expect(classifyHash(null)).toBe('empty');
    expect(classifyHash(undefined)).toBe('empty');
  });
});

describe('password verify dispatch matrix', () => {
  it('bcrypt hash + correct password -> true, re-hashes to scrypt', async () => {
    const { deps, compat } = makeCompat();
    await expect(
      compat.verify({ password: 'Test-Legacy-123!', hash: BCRYPT_HASH }),
    ).resolves.toBe(true);
    expect(deps.bcryptCompare).toHaveBeenCalledTimes(1);
    expect(deps.baVerify).not.toHaveBeenCalled();
    expect(deps.conditionalRehash).toHaveBeenCalledWith(
      BCRYPT_HASH,
      SCRYPT_HASH,
    );
  });

  it('bcrypt hash + wrong password -> false, no re-hash', async () => {
    const { deps, compat } = makeCompat();
    await expect(
      compat.verify({ password: 'wrong', hash: BCRYPT_HASH }),
    ).resolves.toBe(false);
    expect(deps.conditionalRehash).not.toHaveBeenCalled();
  });

  it('scrypt hash dispatches to BA verify only', async () => {
    const { deps, compat } = makeCompat();
    await expect(
      compat.verify({ password: 'Test-BA-123!', hash: SCRYPT_HASH }),
    ).resolves.toBe(true);
    await expect(
      compat.verify({ password: 'wrong', hash: SCRYPT_HASH }),
    ).resolves.toBe(false);
    expect(deps.bcryptCompare).not.toHaveBeenCalled();
    expect(deps.conditionalRehash).not.toHaveBeenCalled();
  });

  it('malformed hashes -> false without throwing', async () => {
    const { compat } = makeCompat();
    for (const hash of ['', 'not-a-hash', '$2b$12$truncated', 'abc:def']) {
      await expect(
        compat.verify({ password: 'whatever', hash }),
      ).resolves.toBe(false);
    }
  });

  it('re-hash failure never fails the login', async () => {
    const { compat } = makeCompat({
      conditionalRehash: jest.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(
      compat.verify({ password: 'Test-Legacy-123!', hash: BCRYPT_HASH }),
    ).resolves.toBe(true);
  });

  it('hash() is always BA scrypt', async () => {
    const { deps, compat } = makeCompat();
    await expect(compat.hash('New-Password-123!')).resolves.toBe(SCRYPT_HASH);
    expect(deps.baHash).toHaveBeenCalledWith('New-Password-123!');
  });
});

describe('lockout (D5: 4 failures -> 15 minutes)', () => {
  function makeStore(initial = 0) {
    const state = {
      id: 'profile-1',
      failedLoginAttempts: initial,
      lockoutUntil: null as Date | null,
    };
    const store: LockoutProfileStore = {
      findByEmail: jest.fn(async () => ({ ...state })),
      incrementFailures: jest.fn(async (_id, lockoutUntil) => {
        if (state.failedLoginAttempts >= LOCKOUT_MAX_FAILURES) {
          return { count: 0 };
        }
        state.failedLoginAttempts += 1;
        if (lockoutUntil) state.lockoutUntil = lockoutUntil;
        return { count: 1 };
      }),
      resetFailures: jest.fn(async () => {
        state.failedLoginAttempts = 0;
        state.lockoutUntil = null;
      }),
    };
    return { state, store };
  }

  it('locks on the 4th failure, not before (MT + legacy parity)', async () => {
    const { state, store } = makeStore();
    const now = new Date('2026-12-16T00:00:00Z');
    for (let i = 1; i <= 3; i++) {
      await expect(
        recordFailedLogin(store, { email: 'a@b.c' }, now),
      ).resolves.toBe(false);
    }
    await expect(
      recordFailedLogin(store, { email: 'a@b.c' }, now),
    ).resolves.toBe(true);
    expect(state.lockoutUntil?.getTime()).toBe(now.getTime() + 15 * 60 * 1000);
    expect(isLockedOut(state, now)).toBe(true);
    expect(
      isLockedOut(state, new Date(now.getTime() + 16 * 60 * 1000)),
    ).toBe(false);
  });

  it('expired lockout resets the counter instead of locking forever', async () => {
    const { state, store } = makeStore(LOCKOUT_MAX_FAILURES);
    const now = new Date('2026-12-16T00:00:00Z');
    state.lockoutUntil = new Date(now.getTime() - 1000);
    await expect(
      recordFailedLogin(store, { email: 'a@b.c' }, now),
    ).resolves.toBe(false);
    expect(state.failedLoginAttempts).toBe(1);
    expect(state.lockoutUntil).toBeNull();
  });

  it('success resets the counter', async () => {
    const { state, store } = makeStore(3);
    await recordSuccessfulLogin(store, { email: 'a@b.c' });
    expect(state.failedLoginAttempts).toBe(0);
    expect(state.lockoutUntil).toBeNull();
  });

  it('unknown identifier never locks or throws', async () => {
    const store: LockoutProfileStore = {
      findByEmail: jest.fn(async () => null),
      incrementFailures: jest.fn(async () => ({ count: 0 })),
      resetFailures: jest.fn(async () => undefined),
    };
    await expect(
      recordFailedLogin(store, { email: 'ghost@b.c' }),
    ).resolves.toBe(false);
  });
});

describe('special-character passwords roundtrip (Boss 2026-12-21)', () => {
  const { hashPassword, verifyPassword } = require('better-auth/crypto');
  const passwords = [
    'P@ss#w0rd$%&*!?',
    '  leading and trailing  ',
    'pa"ss\'word\\back/slash',
    'বাংলা পাসওয়ার্ড ১২৩!',
    'emoji🔐pass✨word',
    'tab\tand space pass',
  ];
  it.each(passwords)('BA scrypt hash->verify exact: %j', async (pw) => {
    const hash = await hashPassword(pw);
    await expect(verifyPassword({ password: pw, hash })).resolves.toBe(true);
    // BA hash/verify both trim, consistently on reset and login paths.
    await expect(
      verifyPassword({ password: pw.trim(), hash }),
    ).resolves.toBe(true);
  });
  it.each(passwords)('legacy bcrypt hash->compat verify exact: %j', async (pw) => {
    const hash = bcrypt.hashSync(pw, 4);
    const { compat } = makeCompat();
    await expect(compat.verify({ password: pw, hash })).resolves.toBe(true);
  });
});
