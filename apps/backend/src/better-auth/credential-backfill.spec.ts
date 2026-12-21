import {
  runCredentialBackfill,
  type BackfillPrisma,
} from './credential-backfill';

const BCRYPT = '$2b$12$' + 'x'.repeat(53);
const SCRYPT = `${'a'.repeat(32)}:${'b'.repeat(128)}`;

function makeFakePrisma() {
  const profiles: any[] = [
    {
      id: 'p1',
      firstName: 'Legacy',
      lastName: 'Admin',
      email: 'admin@example.com',
      phoneNumber: '+8801711111111',
      password: BCRYPT,
      emailVerified: true,
      role: 'admin',
      betterAuthUserId: null,
    },
    {
      id: 'p2',
      firstName: 'Dual',
      lastName: 'Written',
      email: 'dual@example.com',
      phoneNumber: '+8801722222222',
      password: BCRYPT,
      emailVerified: true,
      role: 'customer',
      betterAuthUserId: 'ba-2',
    },
    {
      id: 'p3',
      firstName: 'Odd',
      lastName: 'Hash',
      email: 'odd@example.com',
      phoneNumber: '+8801733333333',
      password: 'not-a-hash',
      emailVerified: false,
      role: 'customer',
      betterAuthUserId: 'ba-3',
    },
  ];
  const baUsers: any[] = [
    { id: 'ba-2', email: 'dual@example.com', phoneNumber: null },
    { id: 'ba-3', email: 'odd@example.com', phoneNumber: null },
  ];
  const accounts: any[] = [
    // Pre-Phase-3 dual-write row: scrypt, providerId 'email'.
    {
      id: 'acc-2',
      userId: 'ba-2',
      accountId: 'dual@example.com',
      providerId: 'email',
      password: SCRYPT,
    },
    {
      id: 'acc-g',
      userId: 'ba-3',
      accountId: 'google-sub',
      providerId: 'google',
      password: null,
    },
  ];

  const prisma: BackfillPrisma = {
    userProfile: {
      findMany: jest.fn(async (args: any) => {
        const sorted = [...profiles].sort((a, b) => a.id.localeCompare(b.id));
        const start = args.cursor
          ? sorted.findIndex((p) => p.id === args.cursor.id) + 1
          : 0;
        return sorted.slice(start, start + args.take);
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const profile = profiles.find((p) => p.id === where.id);
        if (!profile || profile.betterAuthUserId !== where.betterAuthUserId)
          return { count: 0 };
        Object.assign(profile, data);
        return { count: 1 };
      }),
    },
    betterAuthUser: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id
          ? (baUsers.find((u) => u.id === where.id) ?? null)
          : (baUsers.find((u) => u.email === where.email) ?? null),
      ),
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.email)
          return (
            baUsers.find(
              (u) =>
                u.email.toLowerCase() ===
                String(where.email.equals).toLowerCase(),
            ) ?? null
          );
        return baUsers.find((u) => u.phoneNumber === where.phoneNumber) ?? null;
      }),
      create: jest.fn(async ({ data }: any) => {
        baUsers.push({ ...data });
        return { id: data.id };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const user = baUsers.find((u) => u.id === where.id);
        if (!user || (where.phoneNumber === null && user.phoneNumber)) {
          return { count: 0 };
        }
        Object.assign(user, data);
        return { count: 1 };
      }),
    },
    betterAuthAccount: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          accounts.find(
            (a) => a.userId === where.userId && a.providerId === where.providerId,
          ) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        accounts.push({ ...data });
        return data;
      }),
    },
  };
  return { prisma, profiles, baUsers, accounts };
}

const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

describe('credential backfill', () => {
  beforeEach(() => jest.clearAllMocks());

  it('creates BA user + credential row verbatim for legacy profiles', async () => {
    const { prisma, profiles, accounts } = makeFakePrisma();
    const counts = await runCredentialBackfill(prisma, { logger });

    expect(counts.census).toEqual({
      profiles: 3,
      bcrypt: 2,
      baScrypt: 0,
      other: 1,
      empty: 0,
    });
    expect(counts.baUsersCreated).toBe(1);
    // p1 (bcrypt verbatim), p2 (scrypt copied from 'email' row),
    // p3 (unknown format copied verbatim; census flags it).
    expect(counts.credentialRowsCreated).toBe(3);

    const p1Credential = accounts.find(
      (a) => a.providerId === 'credential' && a.password === BCRYPT,
    );
    expect(p1Credential).toBeDefined();
    expect(p1Credential.accountId).toBe(p1Credential.userId);
    expect(profiles[0].betterAuthUserId).toBe(p1Credential.userId);

    const p2Credential = accounts.find(
      (a) => a.userId === 'ba-2' && a.providerId === 'credential',
    );
    expect(p2Credential.password).toBe(SCRYPT);
    // Legacy rows untouched (rollback safety).
    expect(
      accounts.find((a) => a.id === 'acc-2').password,
    ).toBe(SCRYPT);
    expect(profiles[0].password).toBe(BCRYPT);
  });


  it('never backfills the guest placeholder hash', async () => {
    const { prisma, profiles, accounts } = makeFakePrisma();
    profiles.push({
      id: 'p4',
      firstName: 'Guest',
      lastName: 'Customer',
      email: 'cust_8801744444444@example.com',
      phoneNumber: '+8801744444444',
      password:
        '$2a$12$5K1R68iJb0Z2kYf.p0jOeuZ/XmS9M0d.6oZc1p9e6p9z1a2b3c4d5',
      emailVerified: false,
      role: 'customer',
      betterAuthUserId: null,
    });
    const counts = await runCredentialBackfill(prisma, { logger });
    expect(counts.skipped).toBeGreaterThanOrEqual(1);
    expect(
      accounts.some(
        (a) =>
          a.providerId === 'credential' &&
          a.password.startsWith('$2a$12$5K1R68iJb0Z2kYf'),
      ),
    ).toBe(false);
  });

  it('is idempotent: a second run inserts nothing', async () => {
    const { prisma, accounts, baUsers } = makeFakePrisma();
    await runCredentialBackfill(prisma, { logger });
    const accountCount = accounts.length;
    const userCount = baUsers.length;

    const second = await runCredentialBackfill(prisma, { logger });
    expect(second.baUsersCreated).toBe(0);
    expect(second.credentialRowsCreated).toBe(0);
    expect(second.credentialRowsAlreadyPresent).toBe(3);
    expect(accounts.length).toBe(accountCount);
    expect(baUsers.length).toBe(userCount);
  });

  it('repairs a stale betterAuthUserId (BA row missing) instead of FK-failing forever', async () => {
    const { prisma, profiles, baUsers, accounts } = makeFakePrisma();
    profiles.push({
      id: 'p9',
      firstName: 'Stale',
      lastName: 'Link',
      email: 'Stale@Example.com',
      phoneNumber: '+8801799999999',
      password: BCRYPT,
      emailVerified: true,
      role: 'admin',
      betterAuthUserId: 'ba-missing',
    });
    const counts = await runCredentialBackfill(prisma, { logger });
    expect(counts.errored).toBe(0);
    const repaired = profiles.find((p) => p.id === 'p9');
    expect(repaired.betterAuthUserId).not.toBe('ba-missing');
    const baUser = baUsers.find((u) => u.id === repaired.betterAuthUserId);
    expect(baUser.email).toBe('stale@example.com');
    expect(
      accounts.some(
        (a) => a.userId === baUser.id && a.providerId === 'credential',
      ),
    ).toBe(true);
  });
});
