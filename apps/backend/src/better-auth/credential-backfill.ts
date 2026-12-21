// Boot-time credential backfill (Phase 3 expand, PLAN.md §2/§3 row 3).
//
// Every legacy UserProfile must be able to sign in through Better Auth
// with its OLD password. BA looks the password up on a credential
// account row (providerId 'credential', accountId = BA user id), but at
// head 3c8f3776 the dual-write code created rows with providerId 'email'
// and accountId = email — BA's sign-in never finds those. This job
// therefore, idempotently and resumably:
//
//   1. Links each profile to a BA user (creating one when missing, or
//      linking the existing BA user with the same email).
//   2. Ensures a 'credential' account row exists, copying the hash
//      VERBATIM — the pre-existing 'email' row's scrypt hash when there
//      is one, otherwise the legacy bcrypt hash from
//      UserProfile.password (dual-verify handles it; first BA login
//      re-hashes to scrypt). Hashes are never re-hashed here and the
//      legacy column / 'email' rows are never modified, so rollback to
//      the prior image keeps working.
// Re-runs insert nothing (existence is checked per profile; the cursor
// walks profiles in id order in bounded batches, so a killed run
// resumes by simply running again). Counts only are logged — never
// emails, hashes, or other credential material. A format census
// (bcrypt / scrypt / other / empty, counts only) runs first; a large
// 'other' population is the PLAN.md §2 cutover blocker signal.
import { randomUUID } from 'crypto';
import { classifyHash } from './password-compat';
import { normalizePhone } from '../common/utils/phone-utils';

/** Guest placeholder hash written by customers.service findOrCreateCustomer:
 * an unusable credential with no known password. Never backfill it —
 * those customers claim the account via phone/social/reset. */
export const GUEST_PLACEHOLDER_HASH =
  '$2a$12$5K1R68iJb0Z2kYf.p0jOeuZ/XmS9M0d.6oZc1p9e6p9z1a2b3c4d5';

export interface BackfillLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

export interface BackfillCounts {
  census: {
    profiles: number;
    bcrypt: number;
    baScrypt: number;
    other: number;
    empty: number;
  };
  baUsersCreated: number;
  baUsersLinkedExisting: number;
  credentialRowsCreated: number;
  credentialRowsAlreadyPresent: number;
  phoneSkippedConflicts: number;
  skipped: number;
  guestSkipped: number;
  errored: number;
}

// Structural subset of PrismaClient the job needs — injectable in tests
// without a database. The real PrismaService satisfies it.
export interface BackfillPrisma {
  userProfile: {
    findMany(args: any): Promise<any[]>;
    updateMany(args: any): Promise<{ count: number }>;
  };
  betterAuthUser: {
    findUnique(args: any): Promise<any | null>;
    findFirst(args: any): Promise<any | null>;
    create(args: any): Promise<any>;
    updateMany(args: any): Promise<{ count: number }>;
  };
  betterAuthAccount: {
    findFirst(args: any): Promise<any | null>;
    create(args: any): Promise<any>;
  };
}

const PROFILE_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phoneNumber: true,
  password: true,
  emailVerified: true,
  role: true,
  betterAuthUserId: true,
} as const;

export async function runCredentialBackfill(
  prisma: BackfillPrisma,
  options: { batchSize?: number; logger?: BackfillLogger } = {},
): Promise<BackfillCounts> {
  const batchSize = options.batchSize ?? 200;
  const logger = options.logger ?? console;
  const counts: BackfillCounts = {
    census: { profiles: 0, bcrypt: 0, baScrypt: 0, other: 0, empty: 0 },
    baUsersCreated: 0,
    baUsersLinkedExisting: 0,
    credentialRowsCreated: 0,
    credentialRowsAlreadyPresent: 0,
    phoneSkippedConflicts: 0,
    skipped: 0,
    guestSkipped: 0,
    errored: 0,
  };

  // --- Profile walk (cursor by id, resumable) ----------------------------
  let cursor: string | undefined;
  for (;;) {
    const profiles = await prisma.userProfile.findMany({
      select: PROFILE_SELECT,
      orderBy: { id: 'asc' },
      take: batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (profiles.length === 0) break;
    cursor = profiles[profiles.length - 1].id;

    for (const profile of profiles) {
      counts.census.profiles += 1;
      const format = classifyHash(profile.password);
      if (format === 'bcrypt') counts.census.bcrypt += 1;
      else if (format === 'ba-scrypt') counts.census.baScrypt += 1;
      else if (format === 'empty') counts.census.empty += 1;
      else counts.census.other += 1;

      try {
        await backfillProfile(prisma, profile, counts);
      } catch (err) {
        // One bad profile must not block the rest; it is retried on the
        // next boot. DB-wide failures surface as many skips + the
        // summary log, and the caller decides boot policy.
        counts.skipped += 1;
        counts.errored += 1;
        // Embed err fields in the message: pino drops a bare second
        // argument, which hid the actual failure in production logs.
        const e = err as { name?: string; code?: string; message?: string };
        logger.error(
          `[BA-backfill] profile ${profile.id} skipped (will retry next boot): ` +
            `${e?.name ?? 'Error'}${e?.code ? ` code=${e.code}` : ''} ${e?.message ?? String(err)}`,
          err,
        );
      }
    }
    if (profiles.length < batchSize) break;
  }

  logger.log(
    `[BA-backfill] census profiles=${counts.census.profiles} ` +
      `bcrypt=${counts.census.bcrypt} scrypt=${counts.census.baScrypt} ` +
      `other=${counts.census.other} empty=${counts.census.empty}; ` +
      `baUsersCreated=${counts.baUsersCreated} ` +
      `linkedExisting=${counts.baUsersLinkedExisting} ` +
      `credentialRowsCreated=${counts.credentialRowsCreated} ` +
      `alreadyPresent=${counts.credentialRowsAlreadyPresent} ` +
      `phoneConflicts=${counts.phoneSkippedConflicts} ` +
      `skipped=${counts.skipped} guestSkipped=${counts.guestSkipped} errored=${counts.errored}`,
  );
  if (counts.census.other > 0) {
    logger.warn(
      `[BA-backfill] ${counts.census.other} profile(s) carry a password ` +
        'hash in an unrecognised format — those users cannot sign in ' +
        'until investigated (PLAN.md §2 census gate). Counts only; ' +
        'inspect via the database, never via logs.',
    );
  }
  return counts;
}

async function backfillProfile(
  prisma: BackfillPrisma,
  profile: any,
  counts: BackfillCounts,
): Promise<void> {
  let baUserId: string | null = profile.betterAuthUserId ?? null;

  // Stale link repair (avelto 2026-12-21): profile points at a BA user
  // row that no longer exists. Previously backfill trusted the link,
  // then credential create died on account_userId_fkey (P2003) every
  // boot forever and those users could never sign in. Verify the row
  // exists; if not, drop the link and fall through to link/create.
  if (baUserId) {
    const linked = await prisma.betterAuthUser.findUnique({
      where: { id: baUserId },
      select: { id: true },
    });
    if (!linked) {
      await prisma.userProfile.updateMany({
        where: { id: profile.id, betterAuthUserId: baUserId },
        data: { betterAuthUserId: null },
      });
      baUserId = null;
    }
  }

  if (!baUserId) {
    // BA sign-in lowercases the email; a mixed-case BA row is never
    // found. Link case-insensitively, create lowercase.
    const existing = await prisma.betterAuthUser.findFirst({
      where: { email: { equals: profile.email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      baUserId = existing.id;
      counts.baUsersLinkedExisting += 1;
    } else {
      // Phone is unique on the BA user (phone-OTP plugin) and must be
      // exact +8801... form. Profiles can share a phone; only claim it
      // when nobody else holds it.
      let phoneNumber: string | null = normalizePhone(profile.phoneNumber || '');
      if (phoneNumber && !/^\+8801[3-9]\d{8}$/.test(phoneNumber)) {
        phoneNumber = null;
      }
      if (phoneNumber) {
        const holder = await prisma.betterAuthUser.findFirst({
          where: { phoneNumber },
          select: { id: true },
        });
        if (holder) {
          phoneNumber = null;
          counts.phoneSkippedConflicts += 1;
        }
      }
      const created = await prisma.betterAuthUser.create({
        data: {
          id: randomUUID(),
          name: `${profile.firstName} ${profile.lastName}`.trim(),
          email: String(profile.email).trim().toLowerCase(),
          emailVerified: profile.emailVerified,
          role: profile.role,
          phoneNumber,
          phoneNumberVerified: false,
          twoFactorEnabled: false,
        },
        select: { id: true },
      });
      baUserId = created.id;
      counts.baUsersCreated += 1;
    }
    // Conditional link: never steal a profile another run just linked.
    await prisma.userProfile.updateMany({
      where: { id: profile.id, betterAuthUserId: null },
      data: { betterAuthUserId: baUserId },
    });
  }

  // Claim the profile phone on an existing BA user too (phone OTP
  // resolves by exact +880 number); only when unheld and unset.
  const claimPhone = normalizePhone(profile.phoneNumber || '');
  if (claimPhone && /^\+8801[3-9]\d{8}$/.test(claimPhone)) {
    const holder = await prisma.betterAuthUser.findFirst({
      where: { phoneNumber: claimPhone },
      select: { id: true },
    });
    if (!holder) {
      await prisma.betterAuthUser.updateMany({
        where: { id: baUserId, phoneNumber: null },
        data: { phoneNumber: claimPhone },
      });
    } else if (holder.id !== baUserId) {
      counts.phoneSkippedConflicts += 1;
    }
  }

  const credential = await prisma.betterAuthAccount.findFirst({
    where: { userId: baUserId, providerId: 'credential' },
    select: { id: true },
  });
  if (credential) {
    counts.credentialRowsAlreadyPresent += 1;
    return;
  }

  // Prefer the dual-written scrypt hash ('email' row) when present;
  // otherwise copy the legacy bcrypt hash verbatim for dual-verify.
  const legacyEmailRow = await prisma.betterAuthAccount.findFirst({
    where: { userId: baUserId, providerId: 'email' },
    select: { password: true },
  });
  const hash = legacyEmailRow?.password || profile.password;
  if (!hash || hash === GUEST_PLACEHOLDER_HASH) {
    // Empty or guest-placeholder credential: no usable password exists,
    // so no credential row is created (counts as skipped, retried
    // harmlessly each boot until the customer claims the account).
    counts.skipped += 1;
    counts.guestSkipped += 1;
    return;
  }

  await prisma.betterAuthAccount.create({
    data: {
      id: randomUUID(),
      userId: baUserId,
      accountId: baUserId,
      providerId: 'credential',
      password: hash,
    },
  });
  counts.credentialRowsCreated += 1;
}
