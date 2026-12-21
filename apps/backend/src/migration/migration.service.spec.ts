import * as crypto from 'crypto';
import * as bcrypt from 'bcryptjs';
import { MigrationService, parseMigrationUrl, isPrivateIp } from './migration.service';
import { generateInstanceKeyPair } from './bundle';

jest.mock('./engine', () => {
  const actual = jest.requireActual('./engine');
  return {
    ...actual,
    buildPackage: jest.fn(async (opts: any) => ({
      manifest: { totals: { rows: 0 }, warnings: [] },
      packageKey: opts.wrap.packageKey ?? Buffer.alloc(32),
      sha256: 'abc',
      bytes: 1,
      frameCount: 1,
      watermark: 0,
    })),
    applyPackage: jest
      .fn()
      .mockRejectedValueOnce(new Error('apply exploded mid-way'))
      .mockResolvedValue({ counts: {}, skipped: [], redirects: [], warnings: [], verify: { ok: true, details: [] } }),
  };
});

function makeService() {
  const sessions = new Map<string, any>();
  const imports = new Map<string, any>();
  const identity = generateInstanceKeyPair();
  const prisma: any = {
    migrationSession: {
      findUnique: jest.fn(async ({ where }: any) => sessions.get(where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => {
        for (const s of sessions.values()) {
          if (where.codeHash && s.codeHash === where.codeHash) return s;
          if (where.direction && s.direction === where.direction && where.state?.notIn && !where.state.notIn.includes(s.state)) return s;
          if (where.state === 'CUTOVER_FREEZE' && s.state === 'CUTOVER_FREEZE') return s;
        }
        return null;
      }),
      findMany: jest.fn(async () => [...sessions.values()]),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: crypto.randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          claimAttempts: 0,
          cutoverPreApproved: false,
          ...data,
        };
        sessions.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = sessions.get(where.id);
        for (const [k, v] of Object.entries(data)) {
          row[k] =
            v && typeof v === 'object' && 'increment' in (v as any)
              ? (row[k] ?? 0) + (v as any).increment
              : v;
        }
        return row;
      }),
      count: jest.fn(async () => sessions.size),
    },
    migrationImport: {
      findUnique: jest.fn(async ({ where }: any) => imports.get(where.id) ?? null),
      findMany: jest.fn(async () => [...imports.values()]),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...data };
        imports.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        Object.assign(imports.get(where.id), data);
        return imports.get(where.id);
      }),
      delete: jest.fn(async ({ where }: any) => imports.delete(where.id)),
    },
    migrationIdentity: {
      findUnique: jest.fn(async () => ({
        id: 'singleton',
        instanceId: 'instance-1',
        publicKey: identity.publicKeyB64,
        privateKeyEnc: `enc:${identity.privateKeyB64}`,
      })),
      create: jest.fn(),
    },
    migrationUploadChunk: { findMany: jest.fn(async () => []), findUnique: jest.fn(), create: jest.fn() },
    migrationRedirect: { findMany: jest.fn(async () => []), createMany: jest.fn() },
    systemSetting: { findMany: jest.fn(async () => [{ key: 'store_name', value: 'Test Store' }]) },
    paymentGateway: { count: jest.fn(async () => 0) },
    courierCredentials: { count: jest.fn(async () => 0) },
    inboxChannelConnection: { count: jest.fn(async () => 0) },
    authSettings: { count: jest.fn(async () => 0) },
    $executeRawUnsafe: jest.fn(async () => 0),
    $queryRawUnsafe: jest.fn(async () => [{ max: BigInt(0) }]),
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  const encryption: any = {
    encrypt: (s: string) => `enc:${s}`,
    decrypt: (s: string) => s.replace(/^enc:/, ''),
  };
  const activity: any = { record: jest.fn(async () => undefined) };
  const features: any = { canUse: jest.fn(() => true) };
  const queue: any = { add: jest.fn(async () => ({})) };
  const service = new MigrationService(prisma, encryption, activity, features, queue);
  return { service, prisma, sessions, imports, activity, features, queue, identity };
}

const actor = async () => ({
  id: 'user-1',
  email: 'boss@example.com',
  role: 'superadmin',
  password: await bcrypt.hash('step-up-password', 4),
});

describe('migration session lifecycle (§8.2)', () => {
  it('creates session with fragment code, stores only hash, one active per store', async () => {
    const { service, sessions } = makeService();
    const me = await actor();
    const created: any = await service.createSession(
      me,
      { mode: 'replace', validity_hours: 12, password: 'step-up-password' },
      'https://source.example',
    );
    expect(created.migration_url).toMatch(
      /^https:\/\/source\.example\/migration\/claim#code=ecomig_/,
    );
    const stored = [...sessions.values()][0];
    const code = created.migration_url.split('#code=')[1];
    expect(stored.codeHash).toBe(
      crypto.createHash('sha256').update(code).digest('hex'),
    );
    expect(JSON.stringify(stored, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(code);
    await expect(
      service.createSession(me, { validity_hours: 12, password: 'step-up-password' }, 'https://x'),
    ).rejects.toThrow(/one active session/);
  });

  it('rejects wrong step-up password and invalid validity', async () => {
    const { service } = makeService();
    const me = await actor();
    await expect(
      service.createSession(me, { validity_hours: 12, password: 'nope' }, 'https://x'),
    ).rejects.toThrow(/Password confirmation/);
    await expect(
      service.createSession(me, { validity_hours: 5, password: 'step-up-password' }, 'https://x'),
    ).rejects.toThrow(/validity_hours/);
  });

  it('claim is single-use; second claim rejected + audited', async () => {
    const { service, activity } = makeService();
    const me = await actor();
    const created: any = await service.createSession(
      me,
      { validity_hours: 6, password: 'step-up-password' },
      'https://source.example',
    );
    const code = created.migration_url.split('#code=')[1];
    const target = generateInstanceKeyPair();
    const claimBody = {
      code,
      target: {
        instance_id: 'target-1',
        public_key_b64: target.publicKeyB64,
        kind: 'single',
        schema_version: '20261221000000',
      },
    };
    const claimed: any = await service.claim(created.id, '1.2.3.4', claimBody);
    expect(claimed.access_token).toMatch(/^ecomig_at_/);
    expect(claimed.package_key_wrapped_to_target).toBeTruthy();
    await expect(service.claim(created.id, '1.2.3.4', claimBody)).rejects.toThrow(
      /already been claimed/,
    );
    const events = activity.record.mock.calls.map((c: any) => c[0].action);
    expect(events).toContain('migration.session.claimed');
    expect(events).toContain('migration.claim.rejected');
  });

  it('revoked and expired codes are rejected', async () => {
    const { service, sessions } = makeService();
    const me = await actor();
    const created: any = await service.createSession(
      me,
      { validity_hours: 1, password: 'step-up-password' },
      'https://source.example',
    );
    const code = created.migration_url.split('#code=')[1];
    const target = generateInstanceKeyPair();
    const body = {
      code,
      target: { instance_id: 't', public_key_b64: target.publicKeyB64, kind: 'single' },
    };
    await service.revokeSession(me, created.id);
    await expect(service.claim(created.id, '1.2.3.4', body)).rejects.toThrow(/revoked/);

    const second = makeService();
    const created2: any = await second.service.createSession(
      me,
      { validity_hours: 1, password: 'step-up-password' },
      'https://source.example',
    );
    const stored = [...second.sessions.values()][0];
    stored.expiresAt = new Date(Date.now() - 1000);
    const code2 = created2.migration_url.split('#code=')[1];
    await expect(
      second.service.claim(created2.id, '1.2.3.4', { ...body, code: code2 }),
    ).rejects.toThrow(/expired/);
    void sessions;
  });

  it('extend enforces the 7-day cap', async () => {
    const { service, sessions } = makeService();
    const me = await actor();
    const created: any = await service.createSession(
      me,
      { validity_hours: 72, password: 'step-up-password' },
      'https://source.example',
    );
    const extended: any = await service.extendSession(me, created.id, 72);
    expect(new Date(extended.expires_at).getTime()).toBeGreaterThan(Date.now());
    const stored = [...sessions.values()][0];
    stored.createdAt = new Date(Date.now() - 6.9 * 24 * 3600 * 1000);
    stored.expiresAt = new Date(Date.now() + 3600 * 1000);
    await expect(service.extendSession(me, created.id, 72)).rejects.toThrow(/7-day/);
  });

  it('flag locked blocks session creation', async () => {
    const { service, features } = makeService();
    features.canUse.mockReturnValue(false);
    const me = await actor();
    await expect(
      service.createSession(me, { validity_hours: 12, password: 'step-up-password' }, 'https://x'),
    ).rejects.toThrow(/locked/);
  });
});

describe('import apply failure auto-rollback (§12)', () => {
  it('restores snapshot and ends ROLLED_BACK when apply throws', async () => {
    const { service, imports } = makeService();
    const imp: any = {
      id: 'import-1',
      migrationId: 'mig-1',
      mode: 'replace',
      state: 'APPLYING',
      packagePath: '/tmp/pkg.ecomate',
      packageKeyEnc: `enc:${Buffer.alloc(32).toString('base64')}`,
      snapshotBackupId: null,
      result: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    imports.set(imp.id, imp);
    await service.runApplyImport('import-1');
    expect(imp.state).toBe('ROLLED_BACK');
    expect(imp.error).toMatch(/apply exploded/);
    expect(imp.snapshotBackupId).toBeTruthy(); // snapshot taken before apply
  });
});

describe('url + SSRF helpers (§8.1/§15)', () => {
  it('parses fragment code', () => {
    const parsed = parseMigrationUrl('https://shop.example/migration/claim#code=ecomig_abc');
    expect(parsed.baseUrl).toBe('https://shop.example');
    expect(parsed.code).toBe('ecomig_abc');
    expect(() => parseMigrationUrl('https://shop.example/migration/claim')).toThrow();
  });

  it('classifies private IPs', () => {
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
  });
});

describe('status job fields for admin cutover gate (§9.5)', () => {
  it('exposes state, running status, verifyPassed, snapshot, storeName, counts', async () => {
    const { service, sessions } = makeService();
    sessions.set('s1', {
      id: 's1', migrationId: 'm1', direction: 'target', transport: 'live',
      mode: 'replace', state: 'DELTA', progress: { phase: 'DELTA', percent: 90, done: 9, total: 10 },
      result: { verify: { ok: true, details: [] }, snapshot: { expiresAt: '2027-01-01T00:00:00.000Z' } },
      snapshotBackupId: '/snap/s1.ecomate', frozenAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const status: any = await service.status();
    expect(status.storeName).toBe('Test Store');
    expect(status.counts).toEqual({});
    const job = status.jobs.find((j: any) => j.id === 's1');
    expect(job.state).toBe('DELTA');
    expect(job.status).toBe('running');
    expect(job.verifyPassed).toBe(true);
    expect(job.snapshot.exists).toBe(true);
    expect(job.canRollback).toBe(true);
  });
});
