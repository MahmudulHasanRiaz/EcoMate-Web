import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import * as crypto from 'crypto';
import * as bcrypt from 'bcryptjs';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { appendFile, mkdir, readFile, rm, stat, writeFile } from 'fs/promises';
import { createReadStream } from 'fs';
import { join } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../common/utils/encryption';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import {
  ENTITY_BY_NAME,
  MIGRATION_ENTITIES,
} from './entities';
import {
  FrameType,
  decryptFrame,
  encryptFrame,
  fingerprintOf,
  generateInstanceKeyPair,
  indexPackageFrames,
  readByteRange,
  readFrameBytes,
  readPackageHeader,
  signBytes,
  unwrapPackageKeyAsTarget,
  unwrapPackageKeyWithPassphrase,
  verifyBytes,
  verifyPackage,
  wrapPackageKeyForTarget,
} from './bundle';
import {
  applyPackage,
  buildPackage,
  checkCompatibility,
  mediaRelPath,
  readEntityChunks,
  readManifest,
  reconnectChecklist,
  uploadsDir,
  workDir,
  SCHEMA_VERSION,
  type Manifest,
} from './engine';
import { decodeRow, encodeRow } from './copy-text';
import { migError } from './migration.errors';

export const MIGRATION_QUEUE = 'migration';
const VALIDITY_HOURS = [1, 6, 12, 24, 72];
const MAX_SESSION_MS = 7 * 24 * 3600 * 1000;
const FREEZE_TIMEOUT_MS = 30 * 60 * 1000;
const CHUNK_SIZE = 8 * 1024 * 1024;
const SOURCE_TERMINAL = ['COMPLETED', 'REVOKED', 'EXPIRED', 'CANCELLED', 'FAILED'];
const TARGET_TERMINAL = ['ACTIVE', 'CANCELLED', 'FAILED', 'ROLLED_BACK'];

export interface Actor {
  id?: string;
  email?: string;
  role?: string;
  password?: string;
}

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}
function timingSafeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

@Injectable()
export class MigrationService implements OnModuleInit {
  private readonly logger = new Logger(MigrationService.name);
  private claimAttemptsByIp = new Map<string, number[]>();
  private frameIndexCache = new Map<string, Awaited<ReturnType<typeof indexPackageFrames>>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly activity: ActivityLogsService,
    private readonly features: FeatureFlagsService,
    @InjectQueue(MIGRATION_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    // Schema probe (existing pattern: log, never crash boot).
    try {
      await (this.prisma as any).migrationSession.count();
    } catch (err) {
      this.logger.error(
        `Migration tables missing — run migration 20261221000000_migration_feature. ${err instanceof Error ? err.message : ''}`,
      );
    }
    const janitor = setInterval(() => {
      void this.janitor().catch((err) =>
        this.logger.warn(`migration janitor: ${err instanceof Error ? err.message : err}`),
      );
    }, 60 * 60 * 1000);
    janitor.unref?.();
  }

  // ---------------------------------------------------------- helpers

  private get db(): any {
    return this.prisma as any;
  }

  assertFlag(): void {
    if (process.env.SKIP_LICENSE_CHECK === 'true') return;
    if (!this.features.canUse('migration')) throw migError.flagLocked();
  }

  /** Step-up auth (§2.3): re-entered password vs superadmin hash. */
  async assertStepUp(actor: Actor, password?: string): Promise<void> {
    if (!password || !actor?.password) throw migError.forbiddenRole();
    const ok = await bcrypt.compare(password, actor.password).catch(() => false);
    if (!ok) throw migError.forbiddenRole('Password confirmation failed.');
  }

  async identity(): Promise<{ instanceId: string; publicKeyB64: string; privateKeyB64: string }> {
    let row = await this.db.migrationIdentity.findUnique({ where: { id: 'singleton' } });
    if (!row) {
      const keys = generateInstanceKeyPair();
      row = await this.db.migrationIdentity.create({
        data: {
          id: 'singleton',
          instanceId: crypto.randomUUID(),
          publicKey: keys.publicKeyB64,
          privateKeyEnc: this.encryption.encrypt(keys.privateKeyB64),
        },
      });
    }
    return {
      instanceId: row.instanceId,
      publicKeyB64: row.publicKey,
      privateKeyB64: this.encryption.decrypt(row.privateKeyEnc),
    };
  }

  private async storeIdentity(): Promise<{ name: string; domain: string }> {
    const rows = await this.db.systemSetting
      .findMany({ where: { key: { in: ['store_name', 'store_domain', 'site_url'] } } })
      .catch(() => []);
    const map = Object.fromEntries(rows.map((r: any) => [r.key, r.value]));
    let domain = map.store_domain || '';
    if (!domain && map.site_url) {
      try {
        domain = new URL(map.site_url).host;
      } catch {
        domain = '';
      }
    }
    if (!domain && process.env.APP_URL) {
      try {
        domain = new URL(process.env.APP_URL).host;
      } catch {
        domain = '';
      }
    }
    return { name: map.store_name || 'EcoMate Store', domain };
  }

  async audit(
    event: string,
    actor: Actor | 'system',
    migrationId: string,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    await this.activity
      .record({
        actorUserId: actor === 'system' ? null : actor.id ?? null,
        actorName: actor === 'system' ? 'system' : actor.email ?? 'superadmin',
        actorEmail: actor === 'system' ? null : actor.email ?? null,
        actorRole: actor === 'system' ? 'system' : actor.role ?? null,
        action: event,
        category: 'migration',
        entityType: 'migration',
        entityId: migrationId,
        summary: event,
        metadata: { migration_id: migrationId, ...details },
      })
      .catch(() => undefined);
  }

  private sessionView(s: any): Record<string, unknown> {
    return {
      id: s.id,
      migration_id: s.migrationId,
      direction: s.direction,
      transport: s.transport,
      mode: s.mode,
      state: s.state,
      expires_at: s.expiresAt,
      claimed_at: s.claimedAt,
      target_instance_id: s.targetInstanceId,
      target_kind: s.targetKind,
      source_base_url: s.sourceBaseUrl,
      package_sha256: s.packageSha256,
      progress: s.progress,
      result: s.result,
      error: s.error,
      failing_step: s.failingStep,
      watermark: s.watermark != null ? Number(s.watermark) : null,
      applied_watermark: s.appliedWatermark != null ? Number(s.appliedWatermark) : null,
      cutover_pre_approved: s.cutoverPreApproved,
      cutover_requested_at: s.cutoverRequestedAt,
      cutover_approved_at: s.cutoverApprovedAt,
      frozen_at: s.frozenAt,
      snapshot_backup_id: s.snapshotBackupId,
      created_at: s.createdAt,
      updated_at: s.updatedAt,
    };
  }

  private importView(i: any, received?: number[]): Record<string, unknown> {
    const totalChunks = Math.ceil(Number(i.totalBytes) / i.chunkSize);
    return {
      id: i.id,
      import_id: i.id,
      migration_id: i.migrationId,
      mode: i.mode,
      filename: i.filename,
      total_bytes: Number(i.totalBytes),
      package_sha256: i.packageSha256,
      chunk_size: i.chunkSize,
      total_chunks: totalChunks,
      received: received ?? [],
      state: i.state,
      manifest_summary: i.manifestSummary,
      progress: i.progress,
      result: i.result,
      error: i.error,
      failing_step: i.failingStep,
      snapshot_backup_id: i.snapshotBackupId,
      created_at: i.createdAt,
      updated_at: i.updatedAt,
    };
  }

  async status(): Promise<Record<string, unknown>> {
    const [sessions, imports] = await Promise.all([
      this.db.migrationSession.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
      this.db.migrationImport.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const identity = await this.identity().catch(() => null);
    const store = await this.storeIdentity().catch(() => null);
    const countOf = async (delegate: string): Promise<number | undefined> => {
      try {
        const d = this.db[delegate];
        return d?.count ? await d.count() : undefined;
      } catch {
        return undefined;
      }
    };
    const [products, orders, categories] = await Promise.all([
      countOf('product'),
      countOf('order'),
      countOf('category'),
    ]);
    const counts: Record<string, number> = {};
    if (products !== undefined) counts.products = products;
    if (orders !== undefined) counts.orders = orders;
    if (categories !== undefined) counts.categories = categories;
    // Admin job status vocabulary (types.ts) vs spec §5 session states.
    const jobStatus = (state: string): string => {
      if (['COMPLETED', 'ACTIVE', 'PACKAGED'].includes(state)) return 'completed';
      if (state === 'FAILED' || state === 'EXPIRED') return 'failed';
      if (state === 'CANCELLED' || state === 'REVOKED') return 'cancelled';
      if (state === 'ROLLED_BACK') return 'rolled_back';
      if (state === 'CREATED' || state === 'UPLOADING') return 'queued';
      return 'running';
    };
    const jobFields = (row: any) => ({
      state: row.state,
      status: jobStatus(row.state),
      mode: row.mode,
      progress: row.progress ?? { phase: row.state, percent: 0, done: 0, total: 0 },
      error: row.error ?? undefined,
      result: row.result ?? undefined,
      // §9.5 cutover gate: UI offers cutover only when verify passed.
      verifyPassed: row.result?.verify?.ok === true,
      snapshot: row.snapshotBackupId
        ? {
            exists: true,
            expiresAt: row.result?.snapshot?.expiresAt ?? undefined,
          }
        : { exists: false },
      canRollback: !!row.snapshotBackupId,
      cutoverStartedAt: row.frozenAt ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
    return {
      licensed: process.env.SKIP_LICENSE_CHECK === 'true' || this.features.canUse('migration'),
      instance_id: identity?.instanceId ?? null,
      signing_fingerprint: identity ? fingerprintOf(identity.publicKeyB64) : null,
      schema_version: SCHEMA_VERSION,
      storeName: store?.name ?? undefined,
      counts,
      sessions: sessions.map((s: any) => this.sessionView(s)),
      imports: imports.map((i: any) => this.importView(i)),
      // Aggregate job/offer shapes for the admin lane.
      jobs: [
        ...sessions.map((s: any) => ({
          id: s.id,
          kind:
            s.transport === 'file'
              ? 'export_file'
              : s.direction === 'source'
                ? 'live_export'
                : 'live_import',
          ...jobFields(s),
        })),
        ...imports.map((i: any) => ({
          id: i.id,
          kind: 'import_file',
          ...jobFields(i),
        })),
      ],
      offers: sessions
        .filter((s: any) => s.direction === 'source' && s.transport === 'live')
        .map((s: any) => ({
          id: s.id,
          url: null, // code shown once at creation, never re-displayed (§8.2)
          expiresAt: s.expiresAt,
          status: SOURCE_TERMINAL.includes(s.state)
            ? s.state.toLowerCase()
            : s.claimedAt
              ? 'used'
              : 'active',
          createdAt: s.createdAt,
        })),
    };
  }

  // ------------------------------------------------- source: sessions

  async createSession(
    actor: Actor,
    body: { mode?: string; validity_hours?: number; target_kind?: string; password?: string; cutover_pre_approved?: boolean },
    origin: string,
  ): Promise<Record<string, unknown>> {
    this.assertFlag();
    await this.assertStepUp(actor, body.password);
    const validity = body.validity_hours ?? 12;
    if (!VALIDITY_HOURS.includes(validity)) throw migError.validity();
    const active = await this.db.migrationSession.findFirst({
      where: {
        direction: 'source',
        transport: 'live',
        state: { notIn: SOURCE_TERMINAL },
      },
    });
    if (active) {
      throw migError.sessionState(
        'Another live migration session is already active for this store (one active session per store, §9.3). Revoke or finish it first.',
      );
    }
    const code = `ecomig_${crypto.randomBytes(32).toString('base64url')}`;
    const migrationId = crypto.randomUUID();
    const session = await this.db.migrationSession.create({
      data: {
        migrationId,
        direction: 'source',
        transport: 'live',
        mode: body.mode === 'merge' ? 'merge' : 'replace',
        state: 'CREATED',
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + validity * 3600 * 1000),
        targetKind: body.target_kind ?? null,
        cutoverPreApproved: !!body.cutover_pre_approved,
        createdById: actor.id ?? null,
      },
    });
    // PREPARE (§9.2): change capture before any snapshot.
    await this.installCapture(session);
    const identity = await this.identity();
    await this.audit('migration.session.created', actor, migrationId, {
      mode: session.mode,
      validity_hours: validity,
    });
    return {
      ...this.sessionView(session),
      migration_url: `${origin}/migration/claim#code=${code}`,
      signing_fingerprint: fingerprintOf(identity.publicKeyB64),
    };
  }

  async getSession(id: string): Promise<Record<string, unknown>> {
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s) throw migError.notFound();
    await this.expireIfNeeded(s);
    const fresh = await this.db.migrationSession.findUnique({ where: { id } });
    return this.sessionView(fresh);
  }

  async extendSession(actor: Actor, id: string, addHours: number): Promise<Record<string, unknown>> {
    const s = await this.mustSession(id);
    if (SOURCE_TERMINAL.includes(s.state)) throw migError.sessionState(`Session is ${s.state}`);
    if (!VALIDITY_HOURS.includes(addHours)) throw migError.validity();
    const base = Math.max(Date.now(), s.expiresAt?.getTime() ?? Date.now());
    const next = new Date(base + addHours * 3600 * 1000);
    const cap = new Date(s.createdAt.getTime() + MAX_SESSION_MS);
    if (next > cap) {
      throw migError.sessionState('Extension would exceed the 7-day hard cap from creation (§8.2).');
    }
    const updated = await this.db.migrationSession.update({
      where: { id },
      data: { expiresAt: next },
    });
    await this.audit('migration.session.extended', actor, s.migrationId, { add_hours: addHours });
    return this.sessionView(updated);
  }

  async revokeSession(actor: Actor, id: string): Promise<Record<string, unknown>> {
    const s = await this.mustSession(id);
    if (s.state === 'COMPLETED') throw migError.sessionState('Session already completed');
    const updated = await this.db.migrationSession.update({
      where: { id },
      data: { state: 'REVOKED', accessTokenHash: null, codeHash: null },
    });
    await this.cleanupCapture(s).catch(() => undefined);
    await this.audit('migration.session.revoked', actor, s.migrationId);
    return this.sessionView(updated);
  }

  async approveCutover(actor: Actor, id: string, password?: string): Promise<Record<string, unknown>> {
    this.assertFlag(); // flag checked at cutover (§2.2)
    await this.assertStepUp(actor, password);
    const s = await this.mustSession(id);
    const updated = await this.db.migrationSession.update({
      where: { id },
      data: { cutoverApprovedAt: new Date() },
    });
    await this.audit('migration.cutover.approved', actor, s.migrationId);
    if (s.cutoverRequestedAt && !s.frozenAt) await this.freeze(s);
    return this.sessionView(await this.db.migrationSession.findUnique({ where: { id } }));
  }

  private async mustSession(id: string): Promise<any> {
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s) throw migError.notFound();
    return s;
  }

  private async expireIfNeeded(s: any): Promise<void> {
    if (
      s.direction === 'source' &&
      !SOURCE_TERMINAL.includes(s.state) &&
      s.expiresAt &&
      s.expiresAt.getTime() < Date.now()
    ) {
      await this.db.migrationSession.update({
        where: { id: s.id },
        data: { state: 'EXPIRED', accessTokenHash: null, codeHash: null },
      });
      await this.cleanupCapture(s).catch(() => undefined);
      await this.audit('migration.session.expired', 'system', s.migrationId);
    }
  }

  // ---------------------------------------------------- peer (source)

  private checkClaimRate(ip: string): void {
    const now = Date.now();
    const hits = (this.claimAttemptsByIp.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= 5) throw migError.rateLimited();
    hits.push(now);
    this.claimAttemptsByIp.set(ip, hits);
  }

  async claim(
    id: string,
    ip: string,
    body: {
      code?: string;
      target?: {
        instance_id?: string;
        public_key_b64?: string;
        kind?: string;
        app_version?: string;
        schema_version?: string;
        store_name?: string;
      };
    },
  ): Promise<Record<string, unknown>> {
    this.checkClaimRate(ip);
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s || s.direction !== 'source' || !body.code) throw migError.codeInvalid();
    await this.db.migrationSession.update({
      where: { id },
      data: { claimAttempts: { increment: 1 } },
    });
    if (s.claimAttempts >= 20) throw migError.rateLimited();
    if (s.state === 'REVOKED') throw migError.sessionRevoked();
    if (s.expiresAt && s.expiresAt.getTime() < Date.now()) throw migError.codeExpired();
    if (!s.codeHash || !timingSafeEqualHex(sha256Hex(body.code), s.codeHash)) {
      await this.audit('migration.claim.rejected', 'system', s.migrationId, { reason: 'code' });
      throw migError.codeInvalid();
    }
    if (s.claimedAt) {
      await this.audit('migration.claim.rejected', 'system', s.migrationId, { reason: 'already_claimed' });
      throw migError.alreadyClaimed();
    }
    this.assertFlag(); // flag checked at claim (§2.2)
    const target = body.target ?? {};
    if (!target.instance_id || !target.public_key_b64) {
      throw migError.sessionState('target.instance_id and target.public_key_b64 are required');
    }
    if (target.schema_version && target.schema_version > SCHEMA_VERSION) {
      // Target newer is fine (additive); source newer than target is
      // checked target-side. Record only.
    }
    const accessToken = `ecomig_at_${crypto.randomBytes(32).toString('base64url')}`;
    const packageKey = crypto.randomBytes(32);
    const wrapped = wrapPackageKeyForTarget(packageKey, target.public_key_b64);
    await this.db.migrationSession.update({
      where: { id },
      data: {
        state: 'CLAIMED',
        claimedAt: new Date(),
        targetInstanceId: target.instance_id,
        targetPublicKey: target.public_key_b64,
        targetKind: target.kind ?? s.targetKind,
        accessTokenHash: sha256Hex(accessToken),
        accessTokenExpiresAt: new Date(
          Math.min(s.expiresAt?.getTime() ?? Date.now() + 24 * 3600 * 1000, Date.now() + 24 * 3600 * 1000),
        ),
        packageKeyEnc: this.encryption.encrypt(packageKey.toString('base64')),
        payloadEnc: this.encryption.encrypt(
          JSON.stringify({ wrapped_key_b64: wrapped.wrapped, ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64 }),
        ),
      },
    });
    await this.audit('migration.session.claimed', 'system', s.migrationId, {
      target_instance_id: target.instance_id,
      target_kind: target.kind ?? null,
    });
    // Snapshot/package in background; target polls session state.
    await this.queue.add('package-live', { sessionId: id }, { jobId: `mig-pkg-${id}` }).catch(() => undefined);
    const identity = await this.identity();
    return {
      access_token: accessToken,
      package_key_wrapped_to_target: wrapped.wrapped,
      ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64,
      source_signing_fingerprint: fingerprintOf(identity.publicKeyB64),
      source_signing_public_key_b64: identity.publicKeyB64,
      manifest_available_at: null,
      state: 'CLAIMED',
      mode: s.mode,
      migration_id: s.migrationId,
    };
  }

  /** Claim when target only has the code (§8.1 URL carries no session id). */
  async claimByCode(ip: string, body: any): Promise<Record<string, unknown>> {
    if (!body?.code) throw migError.codeInvalid();
    const s = await this.db.migrationSession.findFirst({
      where: { codeHash: sha256Hex(body.code), direction: 'source' },
    });
    if (!s) {
      this.checkClaimRate(ip);
      throw migError.codeInvalid();
    }
    const result = await this.claim(s.id, ip, body);
    return { ...result, session_id: s.id };
  }

  /** Authenticate a peer request: bearer token + Ed25519 signature (§8.2). */
  async authenticatePeer(
    id: string,
    method: string,
    path: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string,
  ): Promise<any> {
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s || s.direction !== 'source') throw migError.codeInvalid();
    if (s.state === 'REVOKED') throw migError.sessionRevoked();
    if (s.expiresAt && s.expiresAt.getTime() < Date.now() && s.state !== 'CUTOVER_FREEZE') {
      throw migError.codeExpired();
    }
    const auth = String(headers.authorization ?? '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (
      !token ||
      !s.accessTokenHash ||
      !timingSafeEqualHex(sha256Hex(token), s.accessTokenHash) ||
      (s.accessTokenExpiresAt && s.accessTokenExpiresAt.getTime() < Date.now())
    ) {
      throw migError.codeInvalid();
    }
    const timestamp = String(headers['x-migration-timestamp'] ?? '');
    const signature = String(headers['x-migration-signature'] ?? '');
    const skew = Math.abs(Date.now() - Number(timestamp));
    if (!timestamp || !signature || Number.isNaN(skew) || skew > 5 * 60 * 1000) {
      throw migError.sessionState('Missing or stale request signature');
    }
    const signed = Buffer.from(
      `${method}\n${path}\n${timestamp}\n${sha256Hex(rawBody)}`,
      'utf8',
    );
    if (!s.targetPublicKey || !verifyBytes(s.targetPublicKey, signed, Buffer.from(signature, 'base64'))) {
      throw migError.sessionState('Request signature verification failed');
    }
    return s;
  }

  async refreshToken(s: any): Promise<Record<string, unknown>> {
    const accessToken = `ecomig_at_${crypto.randomBytes(32).toString('base64url')}`;
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: {
        accessTokenHash: sha256Hex(accessToken),
        accessTokenExpiresAt: new Date(
          Math.min(s.expiresAt?.getTime() ?? Date.now() + 24 * 3600 * 1000, Date.now() + 24 * 3600 * 1000),
        ),
      },
    });
    return { access_token: accessToken };
  }

  private async frameIndex(s: any) {
    if (!s.packagePath) throw migError.sessionState('Package is still being prepared');
    let cached = this.frameIndexCache.get(s.id);
    if (!cached) {
      cached = await indexPackageFrames(s.packagePath);
      this.frameIndexCache.set(s.id, cached);
    }
    return cached;
  }

  /** Header + manifest frames bytes (§8.3 manifest). */
  async manifestBytes(s: any): Promise<Buffer> {
    const { headerBytes, index } = await this.frameIndex(s);
    const manifestFrames = index.filter((f) => f.segmentId === 0);
    const end = manifestFrames.length
      ? manifestFrames[manifestFrames.length - 1].offset + manifestFrames[manifestFrames.length - 1].length
      : headerBytes;
    return readByteRange(s.packagePath, 0, end);
  }

  async framesBytes(s: any, fromSeq: number, count: number): Promise<Buffer> {
    const { index } = await this.frameIndex(s);
    const slice = index.filter((f) => f.seq >= fromSeq).slice(0, Math.min(count, 64));
    if (!slice.length) return Buffer.alloc(0);
    const start = slice[0].offset;
    const end = slice[slice.length - 1].offset + slice[slice.length - 1].length;
    return readByteRange(s.packagePath, start, end - start);
  }

  async trailerBytes(s: any): Promise<Buffer> {
    const { trailerOffset } = await this.frameIndex(s);
    const { size } = await stat(s.packagePath);
    return readByteRange(s.packagePath, trailerOffset, size - trailerOffset);
  }

  // ------------------------------------------- change capture + delta

  private capturePrefix(session: any): string {
    return `mig_${session.id.replace(/-/g, '').slice(0, 12)}`;
  }

  async installCapture(session: any): Promise<void> {
    const prefix = this.capturePrefix(session);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "migration_change_log" (
        "seq" BIGSERIAL PRIMARY KEY,
        "migration_id" TEXT NOT NULL,
        "table_name" TEXT NOT NULL,
        "op" CHAR(1) NOT NULL,
        "pk" JSONB NOT NULL,
        "changed_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await this.prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "migration_change_log_mig_seq_idx" ON "migration_change_log" ("migration_id", "seq")`,
    );
    for (const [i, entity] of MIGRATION_ENTITIES.entries()) {
      const fn = `${prefix}_fn_${i}`;
      const pkExpr = (alias: string) =>
        `jsonb_build_object(${entity.primaryKey
          .map((f) => {
            const col = entity.columns.find((c) => c.name === f);
            return `'${f}', ${alias}."${col?.dbName ?? f}"`;
          })
          .join(', ')})`;
      await this.prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fn}"() RETURNS trigger AS $mig$
        BEGIN
          IF TG_OP = 'DELETE' THEN
            INSERT INTO "migration_change_log" ("migration_id","table_name","op","pk")
            VALUES ('${session.migrationId}', '${entity.name}', 'D', ${pkExpr('OLD')});
            RETURN OLD;
          ELSE
            INSERT INTO "migration_change_log" ("migration_id","table_name","op","pk")
            VALUES ('${session.migrationId}', '${entity.name}', CASE WHEN TG_OP='INSERT' THEN 'I' ELSE 'U' END, ${pkExpr('NEW')});
            RETURN NEW;
          END IF;
        END;
        $mig$ LANGUAGE plpgsql`);
      await this.prisma.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS "${prefix}_trg_${i}" ON "${entity.dbName}"`,
      );
      await this.prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${prefix}_trg_${i}"
        AFTER INSERT OR UPDATE OR DELETE ON "${entity.dbName}"
        FOR EACH ROW EXECUTE FUNCTION "${fn}"()`);
    }
    const rows = await this.prisma.$queryRawUnsafe<{ max: bigint | null }[]>(
      `SELECT MAX("seq") AS max FROM "migration_change_log" WHERE "migration_id" = $1`,
      session.migrationId,
    );
    await this.db.migrationSession.update({
      where: { id: session.id },
      data: { watermark: rows[0]?.max ?? BigInt(0) },
    });
  }

  async cleanupCapture(session: any): Promise<void> {
    const prefix = this.capturePrefix(session);
    for (const [i, entity] of MIGRATION_ENTITIES.entries()) {
      await this.prisma
        .$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${prefix}_trg_${i}" ON "${entity.dbName}"`)
        .catch(() => undefined);
      await this.prisma
        .$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${prefix}_fn_${i}"()`)
        .catch(() => undefined);
    }
    await this.prisma
      .$executeRawUnsafe(
        `DELETE FROM "migration_change_log" WHERE "migration_id" = $1`,
        session.migrationId,
      )
      .catch(() => undefined);
  }

  /**
   * Delta batch (§9.4): distinct (table,pk) after `since`, current
   * row state or tombstone, DELTA frames encrypted with package key.
   * Media binaries for changed Media rows ride as MEDIA frames (§10.2).
   */
  async delta(s: any, since: number, limit: number): Promise<Record<string, unknown>> {
    const capped = Math.min(Math.max(limit || 500, 1), 5000);
    const changes = await this.prisma.$queryRawUnsafe<
      { table_name: string; pk: Record<string, unknown>; max_seq: bigint }[]
    >(
      `SELECT "table_name", "pk", MAX("seq") AS max_seq
       FROM "migration_change_log"
       WHERE "migration_id" = $1 AND "seq" > $2
       GROUP BY "table_name", "pk"
       ORDER BY max_seq ASC
       LIMIT $3`,
      s.migrationId,
      BigInt(since),
      capped + 1,
    );
    const hasMore = changes.length > capped;
    const batch = changes.slice(0, capped);
    const newWatermark = batch.length
      ? Number(batch[batch.length - 1].max_seq)
      : since;

    const packageKey = Buffer.from(this.encryption.decrypt(s.packageKeyEnc), 'base64');
    const byTable = new Map<string, { rows: string[]; tombstones: Record<string, unknown>[] }>();
    const secrets: { table: string; pk: Record<string, unknown>; field: string; value: string }[] = [];
    const mediaFrames: Buffer[] = [];
    let seq = 1_000_000_000 + since;

    for (const change of batch) {
      const entity = ENTITY_BY_NAME.get(change.table_name);
      if (!entity) continue;
      if (!byTable.has(entity.name)) byTable.set(entity.name, { rows: [], tombstones: [] });
      const bucket = byTable.get(entity.name)!;
      const row = await this.db[entity.delegate].findFirst({ where: change.pk });
      if (!row) {
        bucket.tombstones.push(change.pk);
        continue;
      }
      const out = { ...row };
      for (const field of entity.secretFields) {
        if (typeof row[field] === 'string' && row[field].length > 0) {
          try {
            secrets.push({
              table: entity.name,
              pk: change.pk,
              field,
              value: this.encryption.decrypt(row[field]),
            });
          } catch {
            throw migError.secretUnreadable(`${entity.name}.${field}`);
          }
          out[field] = '';
        }
      }
      bucket.rows.push(encodeRow(out, entity.columns));
      if (entity.name === 'Media') {
        const rel = mediaRelPath(row.url);
        if (rel) {
          const abs = join(uploadsDir(), rel);
          const data = await readFile(abs).catch(() => null);
          if (data) {
            const meta = Buffer.from(
              JSON.stringify({ path: rel, sha256: crypto.createHash('sha256').update(data).digest('hex') }),
              'utf8',
            );
            // MEDIA delta frame: u32 meta len + meta + binary.
            const metaLen = Buffer.alloc(4);
            metaLen.writeUInt32BE(meta.length, 0);
            mediaFrames.push(
              encryptFrame(packageKey, FrameType.MEDIA, seq++, 0, Buffer.concat([metaLen, meta, data]), true),
            );
          }
        }
      }
    }

    const payload = {
      tables: [...byTable.entries()].map(([table, v]) => ({
        table,
        columns: ENTITY_BY_NAME.get(table)!.columns.map((c) => c.name),
        rows: v.rows,
        tombstones: v.tombstones,
      })),
      secrets,
    };
    const frames: Buffer[] = [
      encryptFrame(packageKey, FrameType.DELTA, seq++, 0, Buffer.from(JSON.stringify(payload), 'utf8'), true),
      ...mediaFrames,
    ];
    return {
      frames_b64: frames.map((f) => f.toString('base64')),
      new_watermark: newWatermark,
      has_more: hasMore,
      source_frozen: s.state === 'CUTOVER_FREEZE',
    };
  }

  async ack(s: any, appliedWatermark: number): Promise<Record<string, unknown>> {
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: { appliedWatermark: BigInt(appliedWatermark) },
    });
    await this.prisma
      .$executeRawUnsafe(
        `DELETE FROM "migration_change_log" WHERE "migration_id" = $1 AND "seq" <= $2`,
        s.migrationId,
        BigInt(appliedWatermark),
      )
      .catch(() => undefined);
    return { ok: true };
  }

  private async freeze(s: any): Promise<void> {
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: { state: 'CUTOVER_FREEZE', frozenAt: new Date() },
    });
    await this.audit('migration.cutover.freeze_started', 'system', s.migrationId);
  }

  async peerCutover(s: any): Promise<Record<string, unknown>> {
    this.assertFlag(); // flag checked at cutover (§2.2)
    if (s.state === 'CUTOVER_FREEZE') return { approved: true, frozen: true };
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: { cutoverRequestedAt: new Date() },
    });
    await this.audit('migration.cutover.requested', 'system', s.migrationId);
    if (s.cutoverPreApproved || s.cutoverApprovedAt) {
      await this.freeze(s);
      return { approved: true, frozen: true };
    }
    return { approved: false, frozen: false, waiting_for_source_approval: true };
  }

  async peerComplete(s: any, finalWatermark?: number): Promise<Record<string, unknown>> {
    await this.cleanupCapture(s).catch(() => undefined);
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: {
        state: 'COMPLETED',
        frozenAt: null,
        accessTokenHash: null,
        appliedWatermark: finalWatermark != null ? BigInt(finalWatermark) : s.appliedWatermark,
      },
    });
    await this.audit('migration.cutover.freeze_ended', 'system', s.migrationId);
    await this.audit('migration.completed', 'system', s.migrationId, {
      final_watermark: finalWatermark ?? null,
    });
    return { ok: true, state: 'COMPLETED' };
  }

  async peerAbort(s: any): Promise<Record<string, unknown>> {
    await this.cleanupCapture(s).catch(() => undefined);
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: { state: 'CANCELLED', frozenAt: null, accessTokenHash: null },
    });
    await this.audit('migration.cancelled', 'system', s.migrationId);
    return { ok: true, state: 'CANCELLED' };
  }

  /** Freeze state for the write-freeze middleware (§9.6). */
  async activeFreeze(): Promise<boolean> {
    const s = await this.db.migrationSession.findFirst({
      where: { direction: 'source', state: 'CUTOVER_FREEZE' },
      orderBy: { frozenAt: 'desc' },
    });
    if (!s) return false;
    if (s.frozenAt && Date.now() - s.frozenAt.getTime() > FREEZE_TIMEOUT_MS) {
      // Hard timeout: auto-unfreeze, back to DELTA (§9.6.6).
      await this.db.migrationSession.update({
        where: { id: s.id },
        data: { state: 'DELTA', frozenAt: null },
      });
      await this.audit('migration.cutover.freeze_ended', 'system', s.migrationId, {
        reason: 'timeout',
      });
      return false;
    }
    return true;
  }

  // --------------------------------------------------- file export

  async createFileExport(
    actor: Actor,
    body: { passphrase?: string; mode?: string; password?: string; exclude_secrets?: string[] },
  ): Promise<Record<string, unknown>> {
    this.assertFlag();
    await this.assertStepUp(actor, body.password);
    if (!body.passphrase || body.passphrase.length < 12) throw migError.passphraseWeak();
    const session = await this.db.migrationSession.create({
      data: {
        migrationId: crypto.randomUUID(),
        direction: 'source',
        transport: 'file',
        mode: body.mode === 'merge' ? 'merge' : 'replace',
        state: 'CREATED',
        payloadEnc: this.encryption.encrypt(
          JSON.stringify({ passphrase: body.passphrase, excludeSecrets: body.exclude_secrets ?? [] }),
        ),
        createdById: actor.id ?? null,
      },
    });
    if (body.exclude_secrets?.length) {
      await this.audit('migration.secret.excluded', actor, session.migrationId, {
        excluded: body.exclude_secrets,
      });
    }
    await this.queue.add('export-file', { sessionId: session.id }, { jobId: `mig-exp-${session.id}` });
    await this.audit('migration.session.created', actor, session.migrationId, { transport: 'file' });
    return this.sessionView(session);
  }

  async downloadInfo(id: string): Promise<{ path: string; filename: string; size: number }> {
    const s = await this.mustSession(id);
    if (!s.packagePath || !['PACKAGED', 'COMPLETED'].includes(s.state)) {
      throw migError.sessionState(`Package not ready (state ${s.state})`);
    }
    const st = await stat(s.packagePath);
    return { path: s.packagePath, filename: `store-${s.migrationId.slice(0, 8)}.ecomate`, size: st.size };
  }

  async resumeJob(actor: Actor, id: string): Promise<Record<string, unknown>> {
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (s) {
      if (s.transport === 'file' && ['CREATED', 'FAILED'].includes(s.state)) {
        await this.db.migrationSession.update({ where: { id }, data: { state: 'CREATED', error: null } });
        await this.queue.add('export-file', { sessionId: id }, { jobId: `mig-exp-${id}-${Date.now()}` });
      } else if (s.direction === 'target' && !TARGET_TERMINAL.includes(s.state)) {
        await this.queue.add('live-pull', { sessionId: id }, { jobId: `mig-pull-${id}-${Date.now()}` });
      } else if (s.direction === 'source' && s.claimedAt && !s.packagePath) {
        await this.queue.add('package-live', { sessionId: id }, { jobId: `mig-pkg-${id}-${Date.now()}` });
      }
      return this.sessionView(await this.db.migrationSession.findUnique({ where: { id } }));
    }
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (imp && imp.state === 'FAILED') {
      await this.queue.add('apply-import', { importId: id }, { jobId: `mig-apply-${id}-${Date.now()}` });
      return this.importView(imp);
    }
    throw migError.notFound('Job');
  }

  // ------------------------------------------------------- imports

  async createImport(
    actor: Actor,
    body: { mode?: string; filename?: string; total_bytes?: number; package_sha256?: string; password?: string },
  ): Promise<Record<string, unknown>> {
    this.assertFlag();
    await this.assertStepUp(actor, body.password);
    if (!body.filename || !body.total_bytes || !body.package_sha256) {
      throw migError.sessionState('filename, total_bytes and package_sha256 are required');
    }
    const imp = await this.db.migrationImport.create({
      data: {
        mode: body.mode === 'merge' ? 'merge' : 'replace',
        filename: body.filename,
        totalBytes: BigInt(body.total_bytes),
        packageSha256: body.package_sha256,
        chunkSize: CHUNK_SIZE,
        state: 'RECEIVING',
        createdById: actor.id ?? null,
      },
    });
    await mkdir(join(workDir(), 'imports', imp.id), { recursive: true });
    return this.importView(imp, []);
  }

  async getImport(id: string): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (!imp) throw migError.notFound('Import');
    const chunks = await this.db.migrationUploadChunk.findMany({
      where: { importId: id },
      select: { index: true },
      orderBy: { index: 'asc' },
    });
    return this.importView(imp, chunks.map((c: any) => c.index));
  }

  async putChunk(
    id: string,
    index: number,
    data: Buffer,
    chunkSha256?: string,
  ): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (!imp) throw migError.notFound('Import');
    if (imp.state !== 'RECEIVING') throw migError.sessionState(`Import is ${imp.state}`);
    const actual = crypto.createHash('sha256').update(data).digest('hex');
    if (chunkSha256 && chunkSha256.toLowerCase() !== actual) throw migError.chunkHash();
    const existing = await this.db.migrationUploadChunk.findUnique({
      where: { importId_index: { importId: id, index } },
    });
    if (existing) {
      if (existing.sha256 !== actual) throw migError.chunkConflict();
      return this.getImport(id); // idempotent re-PUT (§8.4)
    }
    const dir = join(workDir(), 'imports', id);
    await mkdir(dir, { recursive: true });
    const path = join(dir, `chunk-${index}`);
    await writeFile(path, data);
    await this.db.migrationUploadChunk.create({
      data: { importId: id, index, sha256: actual, bytes: data.length, path },
    });
    return this.getImport(id);
  }

  async finalizeImport(
    actor: Actor,
    id: string,
    body: { passphrase?: string },
  ): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (!imp) throw migError.notFound('Import');
    const totalChunks = Math.ceil(Number(imp.totalBytes) / imp.chunkSize);
    const chunks = await this.db.migrationUploadChunk.findMany({
      where: { importId: id },
      orderBy: { index: 'asc' },
    });
    if (chunks.length !== totalChunks) {
      throw migError.sessionState(
        `Upload incomplete: ${chunks.length}/${totalChunks} chunks received`,
      );
    }
    const packagePath = join(workDir(), 'imports', id, 'package.ecomate');
    await writeFile(packagePath, Buffer.alloc(0));
    for (const chunk of chunks) {
      await appendFile(packagePath, await readFile(chunk.path));
    }
    const fileHash = crypto.createHash('sha256');
    for await (const chunk of createReadStream(packagePath)) {
      fileHash.update(chunk as Buffer);
    }
    const fileSha = fileHash.digest('hex');
    // package_sha256 in §8.4 is the whole-file hash the client computed.
    if (fileSha !== imp.packageSha256.toLowerCase()) {
      throw migError.packageInvalid('Assembled package SHA-256 does not match the declared hash');
    }
    const verified = await verifyPackage(packagePath).catch((err) => {
      throw migError.signatureInvalid(err instanceof Error ? err.message : 'Signature verification failed');
    });
    const { header } = await readPackageHeader(packagePath);
    if (!body.passphrase) throw migError.passphraseInvalid();
    let packageKey: Buffer;
    try {
      packageKey = unwrapPackageKeyWithPassphrase(header, body.passphrase);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Unsupported package KDF')) throw err;
      throw migError.passphraseInvalid();
    }
    const { manifest } = await readManifest(packagePath, packageKey);
    const notes = checkCompatibility(manifest);
    const summary = {
      migration_id: manifest.migration_id,
      source: header.source,
      mode: header.mode,
      signing_fingerprint: header.signing.fingerprint,
      snapshot: manifest.snapshot,
      totals: manifest.totals,
      tables: manifest.source_schema.tables.map((t) => ({ name: t.name, row_count: t.row_count })),
      secrets_inventory: manifest.secrets_inventory,
      warnings: [...manifest.warnings, ...notes.map((m) => ({ code: 'MIG_W_SCHEMA_ADDITIVE', message: m }))],
      package_sha256: verified.packageSha256,
    };
    const updated = await this.db.migrationImport.update({
      where: { id },
      data: {
        state: 'STAGED',
        packagePath,
        migrationId: manifest.migration_id,
        // Package key held encrypted-at-rest between finalize and
        // apply (§8.4 two-step), wiped after apply/rollback.
        packageKeyEnc: this.encryption.encrypt(packageKey.toString('base64')),
        manifestSummary: summary as any,
      },
    });
    await this.audit('migration.package.imported', actor, manifest.migration_id, {
      import_id: id,
      stage: 'finalized',
    });
    return { ...this.importView(updated), manifest_summary: summary };
  }

  async applyImport(
    actor: Actor,
    id: string,
    body: { password?: string; confirm_store_name?: string },
  ): Promise<Record<string, unknown>> {
    this.assertFlag();
    await this.assertStepUp(actor, body.password);
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (!imp) throw migError.notFound('Import');
    if (imp.state !== 'STAGED') throw migError.sessionState(`Import is ${imp.state}, not STAGED`);
    if (imp.mode === 'replace' && body.confirm_store_name) {
      const { name } = await this.storeIdentity();
      if (body.confirm_store_name !== name) {
        throw migError.sessionState('Typed store name does not match this store (§11.1 Replace confirmation)');
      }
    }
    await this.db.migrationImport.update({ where: { id }, data: { state: 'APPLYING' } });
    await this.queue.add('apply-import', { importId: id }, { jobId: `mig-apply-${id}` });
    return this.importView(await this.db.migrationImport.findUnique({ where: { id } }));
  }

  async deleteImport(actor: Actor, id: string): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (!imp) throw migError.notFound('Import');
    await rm(join(workDir(), 'imports', id), { recursive: true, force: true }).catch(() => undefined);
    await this.db.migrationImport.delete({ where: { id } });
    await this.audit('migration.cancelled', actor, imp.migrationId ?? id, { import_id: id });
    return { ok: true };
  }

  async rollbackJob(
    actor: Actor,
    id: string,
    body: { password?: string; confirm_store_name?: string },
  ): Promise<Record<string, unknown>> {
    await this.assertStepUp(actor, body.password);
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    const session = imp ? null : await this.db.migrationSession.findUnique({ where: { id } });
    const job = imp ?? session;
    if (!job) throw migError.notFound('Job');
    if (!job.snapshotBackupId) throw migError.sessionState('No migration snapshot exists for this job');
    await this.queue.add(
      'rollback',
      { importId: imp?.id, sessionId: session?.id },
      { jobId: `mig-rollback-${id}-${Date.now()}` },
    );
    await this.audit('migration.rollback.started', actor, job.migrationId ?? id, { manual: true });
    return { ok: true, state: 'ROLLING_BACK' };
  }

  async redirectMap(id: string): Promise<Record<string, unknown>> {
    const rows = await this.db.migrationRedirect.findMany({
      where: { jobId: id },
      orderBy: { fromPath: 'asc' },
    });
    return { redirects: rows.map((r: any) => ({ from: r.fromPath, to: r.toPath })) };
  }

  async checklist(id: string): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    const session = imp ? null : await this.db.migrationSession.findUnique({ where: { id } });
    const result = (imp ?? session)?.result as any;
    return { items: result?.reconnectChecklist ?? [] };
  }

  /** Aggregate job view for admin polling (session or import). */
  async getJob(id: string): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (imp) return { job: { ...this.importView(imp), kind: 'import_file', status: imp.state.toLowerCase() } };
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s) throw migError.notFound('Job');
    return {
      job: {
        ...this.sessionView(s),
        kind: s.transport === 'file' ? 'export_file' : s.direction === 'source' ? 'live_export' : 'live_import',
        status: s.state.toLowerCase(),
      },
    };
  }

  /** Cancel before cutover (§5.3); after cutover only rollback is offered. */
  async cancelJob(actor: Actor, id: string): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    if (imp) return this.deleteImport(actor, id);
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s) throw migError.notFound('Job');
    if (s.frozenAt || ['CUTOVER_FREEZE', 'CUTOVER', 'COMPLETED', 'ACTIVE'].includes(s.state)) {
      throw migError.sessionState('Cutover has begun; only rollback is available (§5.3)');
    }
    await this.cleanupCapture(s).catch(() => undefined);
    const updated = await this.db.migrationSession.update({
      where: { id },
      data: { state: 'CANCELLED', codeHash: null, accessTokenHash: null },
    });
    await this.audit('migration.cancelled', actor, s.migrationId, {});
    return { job: { ...this.sessionView(updated), status: 'cancelled' } };
  }

  /** Target Super Admin requests cutover (§9.6 step 1, step-up §2.3). */
  async requestCutover(actor: Actor, id: string, password?: string): Promise<Record<string, unknown>> {
    await this.assertStepUp(actor, password);
    const s = await this.db.migrationSession.findUnique({ where: { id } });
    if (!s || s.direction !== 'target') throw migError.notFound('Target job');
    const updated = await this.db.migrationSession.update({
      where: { id },
      data: { cutoverRequestedAt: new Date() },
    });
    await this.queue.add('live-pull', { sessionId: id }, { jobId: `mig-cutover-${id}-${Date.now()}` });
    await this.audit('migration.cutover.requested', actor, s.migrationId, {});
    return { job: { ...this.sessionView(updated), status: updated.state.toLowerCase() } };
  }

  /** Checklist complete/dismiss, item-by-item, audited (§13.4). */
  async checklistItem(
    actor: Actor,
    id: string,
    key: string,
    action: 'complete' | 'dismiss',
  ): Promise<Record<string, unknown>> {
    const imp = await this.db.migrationImport.findUnique({ where: { id } });
    const session = imp ? null : await this.db.migrationSession.findUnique({ where: { id } });
    const job: any = imp ?? session;
    if (!job) throw migError.notFound('Job');
    const result = { ...(job.result ?? {}) } as any;
    const items = [...(result.reconnectChecklist ?? [])];
    const idx = items.findIndex((i: any) => i.key === key);
    if (idx === -1) throw migError.notFound('Checklist item');
    items[idx] = { ...items[idx], status: action === 'complete' ? 'verified' : 'dismissed' };
    result.reconnectChecklist = items;
    if (imp) await this.db.migrationImport.update({ where: { id }, data: { result } });
    else await this.db.migrationSession.update({ where: { id }, data: { result } });
    await this.audit(
      action === 'complete' ? 'migration.checklist.item_completed' : 'migration.checklist.item_dismissed',
      actor,
      job.migrationId ?? id,
      { key },
    );
    return { items };
  }

  // ------------------------------------------------- target: connect

  async connect(
    actor: Actor,
    body: {
      url?: string;
      mode?: string;
      password?: string;
      confirm_private_source?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    this.assertFlag();
    await this.assertStepUp(actor, body.password);
    if (!body.url) throw migError.sessionState('url is required');
    const { baseUrl, code, sessionIdHint } = parseMigrationUrl(body.url);
    await this.assertSourceReachable(baseUrl, !!body.confirm_private_source, actor);
    const identity = await this.identity();
    const { name } = await this.storeIdentity();
    // Session id is discovered from the URL path if present, else the
    // source must be addressed as /api/migration/v1/sessions/{id}/claim
    // — our URL carries only the code (§8.1), so the target first
    // resolves code → session via the claim-by-code endpoint.
    const session = await this.db.migrationSession.create({
      data: {
        migrationId: crypto.randomUUID(),
        direction: 'target',
        transport: 'live',
        mode: body.mode === 'merge' ? 'merge' : 'replace',
        state: 'CREATED',
        sourceBaseUrl: baseUrl,
        payloadEnc: this.encryption.encrypt(
          JSON.stringify({ code, sessionIdHint, storeName: name }),
        ),
        createdById: actor.id ?? null,
      },
    });
    await this.queue.add('live-pull', { sessionId: session.id }, { jobId: `mig-pull-${session.id}` });
    await this.audit('migration.session.created', actor, session.migrationId, {
      direction: 'target',
      source: baseUrl,
    });
    return this.sessionView(session);
  }

  /** SSRF guard (§15): https only, no private IPs unless confirmed. */
  async assertSourceReachable(baseUrl: string, confirmPrivate: boolean, actor: Actor): Promise<void> {
    const url = new URL(baseUrl);
    const isLocalhost = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(isLocalhost && process.env.MIGRATION_ALLOW_HTTP_LOCALHOST === 'true')) {
      throw migError.sourceUnreachable('Source URL must be https:// (plain HTTP only for explicit localhost dev override)');
    }
    let addresses: string[] = [];
    if (isIP(url.hostname)) addresses = [url.hostname];
    else {
      try {
        addresses = (await lookup(url.hostname, { all: true })).map((a) => a.address);
      } catch {
        throw migError.sourceUnreachable(`Cannot resolve source host ${url.hostname}`);
      }
    }
    const privateHit = addresses.some((a) => isPrivateIp(a));
    if (privateHit && !confirmPrivate) {
      throw migError.sourceUnreachable(
        'Source resolves to a private/loopback address. Confirm explicitly if this is a LAN-only self-hosted source (confirm_private_source).',
      );
    }
    if (privateHit && confirmPrivate) {
      await this.audit('migration.session.created', actor, 'pending', {
        private_source_confirmed: url.hostname,
      });
    }
  }

  // ------------------------------------------------------ job runners

  async runExportFile(sessionId: string): Promise<void> {
    const s = await this.mustSession(sessionId);
    const payload = JSON.parse(this.encryption.decrypt(s.payloadEnc));
    await this.db.migrationSession.update({ where: { id: sessionId }, data: { state: 'SNAPSHOTTING' } });
    await this.audit('migration.snapshot.started', 'system', s.migrationId);
    try {
      const identity = await this.identity();
      const store = await this.storeIdentity();
      const outPath = join(workDir(), 'exports', `${sessionId}.ecomate`);
      const result = await buildPackage({
        prisma: this.prisma,
        secrets: this.encryption,
        identity,
        migrationId: s.migrationId,
        mode: s.mode,
        outPath,
        storeName: store.name,
        storeDomain: store.domain,
        wrap: { kind: 'passphrase', passphrase: payload.passphrase },
        excludeSecrets: payload.excludeSecrets ?? [],
        onProgress: (phase, entity, done, total) =>
          void this.progress('session', sessionId, phase, entity, done, total),
      });
      await this.db.migrationSession.update({
        where: { id: sessionId },
        data: {
          state: 'PACKAGED',
          packagePath: outPath,
          packageSha256: result.sha256,
          manifest: result.manifest as any,
          payloadEnc: null, // passphrase wiped after packaging
          progress: { phase: 'PACKAGED', percent: 100, done: result.manifest.totals.rows, total: result.manifest.totals.rows },
        },
      });
      await this.audit('migration.snapshot.completed', 'system', s.migrationId);
      await this.audit('migration.package.exported', 'system', s.migrationId, {
        bytes: result.bytes,
        rows: result.manifest.totals.rows,
      });
    } catch (err) {
      await this.failJob('session', sessionId, 'snapshot', err);
      throw err;
    }
  }

  async runPackageLive(sessionId: string): Promise<void> {
    const s = await this.mustSession(sessionId);
    const packageKey = Buffer.from(this.encryption.decrypt(s.packageKeyEnc), 'base64');
    await this.db.migrationSession.update({ where: { id: sessionId }, data: { state: 'SNAPSHOTTING' } });
    await this.audit('migration.snapshot.started', 'system', s.migrationId);
    try {
      const identity = await this.identity();
      const store = await this.storeIdentity();
      const outPath = join(workDir(), 'exports', `${sessionId}.ecomate`);
      const result = await buildPackage({
        prisma: this.prisma,
        secrets: this.encryption,
        identity,
        migrationId: s.migrationId,
        mode: s.mode,
        outPath,
        storeName: store.name,
        storeDomain: store.domain,
        wrap: { kind: 'target', targetPublicKeyB64: s.targetPublicKey, packageKey },
        onProgress: (phase, entity, done, total) =>
          void this.progress('session', sessionId, phase, entity, done, total),
      });
      // Same package key as wrapped to the target at claim (§8.3).
      await this.db.migrationSession.update({
        where: { id: sessionId },
        data: {
          state: 'TRANSFERRING',
          packagePath: outPath,
          packageSha256: result.sha256,
          manifest: result.manifest as any,
          watermark: BigInt(result.watermark),
          progress: { phase: 'TRANSFERRING', percent: 0, done: 0, total: result.frameCount },
        },
      });
      this.frameIndexCache.delete(sessionId);
      await this.audit('migration.snapshot.completed', 'system', s.migrationId);
    } catch (err) {
      await this.failJob('session', sessionId, 'snapshot', err);
      throw err;
    }
  }

  /** Migration-grade snapshot of THIS store (§12, secrets included). */
  private async takeSnapshot(jobId: string, migrationId: string): Promise<{ path: string; keyEnc: string; expiresAt: string }> {
    const identity = await this.identity();
    const store = await this.storeIdentity();
    const packageKey = crypto.randomBytes(32);
    const path = join(workDir(), 'snapshots', `${jobId}.ecomate`);
    await buildPackage({
      prisma: this.prisma,
      secrets: this.encryption,
      identity,
      migrationId,
      mode: 'replace',
      outPath: path,
      storeName: store.name,
      storeDomain: store.domain,
      wrap: { kind: 'raw', packageKey },
    });
    const retentionDays = Math.min(30, Math.max(1, Number(process.env.MIGRATION_SNAPSHOT_RETENTION_DAYS || 7)));
    return {
      path,
      keyEnc: this.encryption.encrypt(packageKey.toString('base64')),
      expiresAt: new Date(Date.now() + retentionDays * 24 * 3600 * 1000).toISOString(),
    };
  }

  async runApplyImport(importId: string): Promise<void> {
    const imp = await this.db.migrationImport.findUnique({ where: { id: importId } });
    if (!imp) return;
    try {
      await this.db.migrationImport.update({ where: { id: importId }, data: { state: 'VERIFYING' } });
      const snapshot = await this.takeSnapshot(importId, imp.migrationId ?? importId);
      await this.db.migrationImport.update({
        where: { id: importId },
        data: {
          state: 'APPLYING',
          snapshotBackupId: snapshot.path,
          result: { snapshot: { path: snapshot.path, keyEnc: snapshot.keyEnc, expiresAt: snapshot.expiresAt } } as any,
        },
      });
      const packageKey = Buffer.from(this.encryption.decrypt(imp.packageKeyEnc), 'base64');
      const result = await applyPackage({
        prisma: this.prisma,
        secrets: this.encryption,
        packagePath: imp.packagePath,
        packageKey,
        mode: imp.mode,
        onProgress: (phase, entity, done, total) =>
          void this.progress('import', importId, phase, entity, done, total),
      });
      await this.persistRedirects(importId, result.redirects);
      const checklist = await this.buildChecklist(result.warnings);
      const finalResult = {
        counts: result.counts,
        skipped: result.skipped.slice(0, 500),
        redirectMap: result.redirects,
        reconnectChecklist: checklist,
        mediaWritten: result.mediaWritten,
        mediaMissing: result.mediaMissing,
        secretsRestored: result.secretsRestored,
        warnings: result.warnings,
        verify: result.verify,
        snapshot: { path: snapshot.path, keyEnc: snapshot.keyEnc, expiresAt: snapshot.expiresAt },
      };
      if (!result.verify.ok) {
        await this.audit('migration.verify.failed', 'system', imp.migrationId ?? importId, {
          details: result.verify.details,
        });
        throw migError.verifyMismatch(result.verify.details.join('; '));
      }
      await this.audit('migration.verify.passed', 'system', imp.migrationId ?? importId);
      await this.db.migrationImport.update({
        where: { id: importId },
        data: {
          state: 'ACTIVE',
          packageKeyEnc: null,
          result: finalResult as any,
          progress: { phase: 'ACTIVE', percent: 100, done: 1, total: 1 },
        },
      });
      await this.audit('migration.completed', 'system', imp.migrationId ?? importId, {
        transport: 'file',
      });
    } catch (err) {
      // Auto-rollback (§12): restore snapshot if one was taken.
      const fresh = await this.db.migrationImport.findUnique({ where: { id: importId } });
      if (fresh?.snapshotBackupId && fresh.state === 'APPLYING') {
        await this.audit('migration.rollback.started', 'system', imp.migrationId ?? importId, { auto: true });
        try {
          await this.restoreSnapshot(fresh.snapshotBackupId, (fresh.result as any)?.snapshot?.keyEnc);
          await this.db.migrationImport.update({
            where: { id: importId },
            data: {
              state: 'ROLLED_BACK',
              packageKeyEnc: null,
              error: err instanceof Error ? err.message : String(err),
              failingStep: 'apply',
            },
          });
          await this.audit('migration.rollback.completed', 'system', imp.migrationId ?? importId);
          return;
        } catch (rollbackErr) {
          this.logger.error(`auto-rollback failed for import ${importId}: ${rollbackErr}`);
        }
      }
      await this.failJob('import', importId, 'apply', err);
      throw err;
    }
  }

  private async restoreSnapshot(path: string, keyEnc?: string): Promise<void> {
    if (!keyEnc) throw new Error('Snapshot key missing');
    const packageKey = Buffer.from(this.encryption.decrypt(keyEnc), 'base64');
    await applyPackage({
      prisma: this.prisma,
      secrets: this.encryption,
      packagePath: path,
      packageKey,
      mode: 'replace',
    });
  }

  async runRollback(data: { importId?: string; sessionId?: string }): Promise<void> {
    const job = data.importId
      ? await this.db.migrationImport.findUnique({ where: { id: data.importId } })
      : await this.db.migrationSession.findUnique({ where: { id: data.sessionId } });
    if (!job?.snapshotBackupId) throw new Error('No snapshot to roll back to');
    await this.restoreSnapshot(job.snapshotBackupId, (job.result as any)?.snapshot?.keyEnc);
    const model = data.importId ? this.db.migrationImport : this.db.migrationSession;
    await model.update({
      where: { id: job.id },
      data: { state: 'ROLLED_BACK', packageKeyEnc: null },
    });
    await this.audit('migration.rollback.completed', 'system', job.migrationId ?? job.id, {
      manual: true,
    });
  }

  private async persistRedirects(jobId: string, redirects: { from: string; to: string }[]): Promise<void> {
    if (!redirects.length) return;
    await this.db.migrationRedirect.createMany({
      data: redirects.map((r) => ({ jobId, fromPath: r.from, toPath: r.to })),
    });
  }

  private async buildChecklist(warnings: { code: string; message: string }[]) {
    const [gateways, couriers, settings, meta, oauth] = await Promise.all([
      this.db.paymentGateway.count({ where: { enabled: true } }).catch(() => 0),
      this.db.courierCredentials.count({ where: { enabled: true } }).catch(() => 0),
      this.db.systemSetting
        .findMany({ where: { key: { startsWith: 'smtp_' } }, select: { key: true } })
        .catch(() => []),
      this.db.inboxChannelConnection.count().catch(() => 0),
      this.db.authSettings.count({ where: { isEnabled: true } }).catch(() => 0),
    ]);
    const excluded = warnings
      .filter((w) => w.code === 'MIG_W_SECRET_EXCLUDED')
      .map((w) => w.message);
    return reconnectChecklist({
      hasGateways: gateways > 0,
      hasCouriers: couriers > 0,
      hasSmtp: settings.length > 0,
      hasSms: false,
      hasMeta: meta > 0,
      hasOAuth: oauth > 0,
      secretsExcluded: excluded,
    });
  }

  private async progress(
    kind: 'session' | 'import',
    id: string,
    phase: string,
    entity: string,
    done: number,
    total: number,
  ): Promise<void> {
    const model = kind === 'session' ? this.db.migrationSession : this.db.migrationImport;
    await model
      .update({
        where: { id },
        data: {
          progress: {
            phase,
            entity,
            done,
            total,
            percent: total ? Math.round((done / total) * 100) : 0,
          },
        },
      })
      .catch(() => undefined);
  }

  private async failJob(
    kind: 'session' | 'import',
    id: string,
    step: string,
    err: unknown,
  ): Promise<void> {
    const model = kind === 'session' ? this.db.migrationSession : this.db.migrationImport;
    const job = await model.findUnique({ where: { id } }).catch(() => null);
    await model
      .update({
        where: { id },
        data: {
          state: 'FAILED',
          error: err instanceof Error ? err.message.slice(0, 2000) : String(err),
          failingStep: step,
        },
      })
      .catch(() => undefined);
    if (job) {
      await this.audit('migration.failed', 'system', job.migrationId ?? id, { step });
    }
  }

  // ---------------------------------------------- target: live pull

  private async peerFetch(
    session: any,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: any; buffer: Buffer }> {
    const identity = await this.identity();
    const rawBody = body ? JSON.stringify(body) : '';
    const timestamp = String(Date.now());
    const signed = Buffer.from(`${method}\n${path}\n${timestamp}\n${sha256Hex(rawBody)}`, 'utf8');
    const accessToken = session.accessTokenEnc
      ? this.encryption.decrypt(session.accessTokenEnc)
      : '';
    const res = await fetch(`${session.sourceBaseUrl}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
        'x-migration-timestamp': timestamp,
        'x-migration-signature': signBytes(identity.privateKeyB64, signed).toString('base64'),
      },
      body: rawBody || undefined,
    }).catch((err) => {
      throw migError.sourceUnreachable(`Cannot reach source: ${err instanceof Error ? err.message : err}`);
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    let json: any = null;
    try {
      json = JSON.parse(buffer.toString('utf8'));
    } catch {
      /* binary */
    }
    return { status: res.status, json, buffer };
  }

  /**
   * Target live migration: claim → snapshot self → pull package →
   * apply → delta loop → cutover → final delta → complete (§9).
   * Resumable: state + package file + watermark persisted; re-running
   * continues from the persisted phase (§8.5).
   */
  async runLivePull(sessionId: string): Promise<void> {
    const s = await this.mustSession(sessionId);
    try {
      await this.livePullInner(s);
    } catch (err) {
      await this.failJob('session', sessionId, 'live-pull', err);
      throw err;
    }
  }

  private async livePullInner(s0: any): Promise<void> {
    let s = s0;
    const identity = await this.identity();

    if (!s.accessTokenEnc) {
      const payload = JSON.parse(this.encryption.decrypt(s.payloadEnc));
      const { name } = await this.storeIdentity();
      // Claim-by-code: source resolves session from code hash.
      const res = await fetch(`${s.sourceBaseUrl}/api/migration/v1/sessions/claim-by-code`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: payload.code,
          target: {
            instance_id: identity.instanceId,
            public_key_b64: identity.publicKeyB64,
            kind: 'single',
            app_version: '0.0.1',
            schema_version: SCHEMA_VERSION,
            store_name: name,
          },
        }),
      }).catch((err) => {
        throw migError.sourceUnreachable(`Cannot reach source: ${err instanceof Error ? err.message : err}`);
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error?.message || `Claim failed (${res.status})`);
      }
      const packageKey = unwrapPackageKeyAsTarget(
        json.package_key_wrapped_to_target,
        json.ephemeral_public_key_b64,
        identity.privateKeyB64,
      );
      s = await this.db.migrationSession.update({
        where: { id: s.id },
        data: {
          state: 'CLAIMED',
          migrationId: json.migration_id ?? s.migrationId,
          mode: json.mode ?? s.mode,
          accessTokenEnc: this.encryption.encrypt(json.access_token),
          packageKeyEnc: this.encryption.encrypt(packageKey.toString('base64')),
          payloadEnc: this.encryption.encrypt(
            JSON.stringify({ sourceSessionId: json.session_id, fingerprint: json.source_signing_fingerprint }),
          ),
          progress: { phase: 'CLAIMED', percent: 5, done: 0, total: 0 },
        },
      });
      await this.audit('migration.session.claimed', 'system', s.migrationId, {
        direction: 'target',
      });
    }

    const payload = JSON.parse(this.encryption.decrypt(s.payloadEnc));
    const sourceSessionId: string = payload.sourceSessionId;
    const base = `/api/migration/v1/sessions/${sourceSessionId}`;

    // Wait for source packaging (SNAPSHOTTING → TRANSFERRING).
    for (;;) {
      const res = await this.peerFetch(s, 'GET', `${base}/peer`);
      if (res.status === 401) {
        const refreshed = await this.peerFetch(s, 'POST', `${base}/refresh`, {});
        if (refreshed.json?.access_token) {
          s = await this.db.migrationSession.update({
            where: { id: s.id },
            data: { accessTokenEnc: this.encryption.encrypt(refreshed.json.access_token) },
          });
          continue;
        }
        throw migError.codeInvalid();
      }
      const state = res.json?.state;
      if (state === 'TRANSFERRING' || state === 'DELTA' || state === 'CUTOVER_FREEZE') break;
      if (SOURCE_TERMINAL.includes(state)) {
        throw migError.sessionState(`Source session ended in state ${state}`);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    // Target snapshot before receiving (§9.2.4).
    if (!s.snapshotBackupId) {
      const snapshot = await this.takeSnapshot(s.id, s.migrationId);
      s = await this.db.migrationSession.update({
        where: { id: s.id },
        data: {
          snapshotBackupId: snapshot.path,
          result: { snapshot: { path: snapshot.path, keyEnc: snapshot.keyEnc, expiresAt: snapshot.expiresAt } } as any,
        },
      });
    }

    // Pull package frames (resume from persisted file size/seq).
    const packagePath = join(workDir(), 'imports', s.id, 'package.ecomate');
    await mkdir(join(workDir(), 'imports', s.id), { recursive: true });
    if (!s.packagePath) {
      await this.db.migrationSession.update({
        where: { id: s.id },
        data: { state: 'RECEIVING' },
      });
      const manifestRes = await this.peerFetch(s, 'GET', `${base}/manifest`);
      if (manifestRes.status !== 200) throw new Error(`Manifest fetch failed (${manifestRes.status})`);
      await writeFile(packagePath, manifestRes.buffer);
      let nextSeq = countFramesInBuffer(manifestRes.buffer);
      for (;;) {
        const res = await this.peerFetch(s, 'GET', `${base}/frames?from_seq=${nextSeq}&count=64`);
        if (res.status !== 200) throw new Error(`Frames fetch failed (${res.status})`);
        if (res.buffer.length === 0) break;
        await appendFile(packagePath, res.buffer);
        nextSeq += countFramesInBuffer(res.buffer);
        await this.progress('session', s.id, 'RECEIVING', 'frames', nextSeq, 0);
        if (res.buffer.length < 64) break;
      }
      const trailerRes = await this.peerFetch(s, 'GET', `${base}/trailer`);
      if (trailerRes.status === 200 && trailerRes.buffer.length) {
        await appendFile(packagePath, trailerRes.buffer);
      }
      s = await this.db.migrationSession.update({
        where: { id: s.id },
        data: { packagePath, state: 'STAGED' },
      });
    }

    const packageKey = Buffer.from(this.encryption.decrypt(s.packageKeyEnc), 'base64');
    const { manifest } = await readManifest(packagePath, packageKey);
    checkCompatibility(manifest);

    if (!['DELTA', 'CUTOVER', 'ACTIVE'].includes(s.state)) {
      await this.db.migrationSession.update({ where: { id: s.id }, data: { state: 'APPLYING' } });
      const result = await applyPackage({
        prisma: this.prisma,
        secrets: this.encryption,
        packagePath,
        packageKey,
        mode: s.mode,
        onProgress: (phase, entity, done, total) =>
          void this.progress('session', s.id, phase, entity, done, total),
      });
      await this.persistRedirects(s.id, result.redirects);
      const checklist = await this.buildChecklist(result.warnings);
      s = await this.db.migrationSession.update({
        where: { id: s.id },
        data: {
          state: 'DELTA',
          appliedWatermark: BigInt(0),
          result: {
            ...(s.result as any),
            counts: result.counts,
            skipped: result.skipped.slice(0, 500),
            redirectMap: result.redirects,
            reconnectChecklist: checklist,
            verify: result.verify,
            warnings: result.warnings,
          } as any,
        },
      });
      await this.audit(
        result.verify.ok ? 'migration.verify.passed' : 'migration.verify.failed',
        'system',
        s.migrationId,
        { details: result.verify.details },
      );
      if (!result.verify.ok) throw migError.verifyMismatch(result.verify.details.join('; '));
    }

    // Delta catch-up loop, then cutover (§9.4–9.6). Watermark here is
    // the source change-log seq; initial value 0 replays everything
    // captured since PREPARE idempotently.
    let watermark = Number(s.appliedWatermark ?? 0);
    const applyDeltaBatch = async (): Promise<{ hasMore: boolean; frozen: boolean }> => {
      const res = await this.peerFetch(
        s,
        'GET',
        `${base}/delta?since=${watermark}&limit=1000`,
      );
      if (res.status !== 200) throw new Error(`Delta fetch failed (${res.status})`);
      for (const frameB64 of res.json.frames_b64 ?? []) {
        const frame = decryptFrame(packageKey, Buffer.from(frameB64, 'base64'));
        if (frame.type === FrameType.DELTA) {
          await this.applyDeltaPayload(JSON.parse(frame.plaintext.toString('utf8')));
        } else if (frame.type === FrameType.MEDIA) {
          const metaLen = frame.plaintext.readUInt32BE(0);
          const meta = JSON.parse(frame.plaintext.subarray(4, 4 + metaLen).toString('utf8'));
          const dest = join(uploadsDir(), meta.path);
          await mkdir(join(dest, '..'), { recursive: true });
          await writeFile(dest, frame.plaintext.subarray(4 + metaLen));
        }
      }
      watermark = res.json.new_watermark;
      await this.db.migrationSession.update({
        where: { id: s.id },
        data: { appliedWatermark: BigInt(watermark) },
      });
      await this.peerFetch(s, 'POST', `${base}/ack`, { applied_watermark: watermark });
      await this.audit('migration.delta.applied', 'system', s.migrationId, { watermark });
      return { hasMore: !!res.json.has_more, frozen: !!res.json.source_frozen };
    };

    for (let i = 0; i < 100; i++) {
      const { hasMore } = await applyDeltaBatch();
      if (!hasMore) break;
    }

    // Cutover: request, wait approval/freeze, final delta, complete.
    await this.db.migrationSession.update({ where: { id: s.id }, data: { state: 'CUTOVER' } });
    await this.audit('migration.cutover.requested', 'system', s.migrationId, { direction: 'target' });
    for (;;) {
      const res = await this.peerFetch(s, 'POST', `${base}/cutover`, {});
      if (res.json?.frozen) break;
      if (res.status >= 400) throw new Error(res.json?.error?.message || 'Cutover request failed');
      await new Promise((r) => setTimeout(r, 5000));
    }
    for (;;) {
      const { hasMore, frozen } = await applyDeltaBatch();
      if (frozen && !hasMore) break;
    }
    await this.peerFetch(s, 'POST', `${base}/complete`, { final_watermark: watermark });
    await this.db.migrationSession.update({
      where: { id: s.id },
      data: {
        state: 'ACTIVE',
        packageKeyEnc: null,
        accessTokenEnc: null,
        progress: { phase: 'ACTIVE', percent: 100, done: 1, total: 1 },
      },
    });
    await this.audit('migration.cutover.completed', 'system', s.migrationId);
    await this.audit('migration.completed', 'system', s.migrationId, { transport: 'live' });
  }

  /** Idempotent delta apply (§9.3): upsert rows, delete tombstones. */
  private async applyDeltaPayload(payload: {
    tables: { table: string; rows: string[]; tombstones: Record<string, unknown>[] }[];
    secrets: { table: string; pk: Record<string, unknown>; field: string; value: string }[];
  }): Promise<void> {
    await this.prisma.$transaction(
      async (tx: any) => {
        for (const table of payload.tables) {
          const entity = ENTITY_BY_NAME.get(table.table);
          if (!entity) continue;
          for (const pk of table.tombstones) {
            await tx[entity.delegate].deleteMany({ where: pk });
          }
          for (const line of table.rows) {
            const row = decodeRow(line, entity.columns);
            const where: Record<string, unknown> = {};
            for (const f of entity.primaryKey) where[f] = row[f];
            const existing = await tx[entity.delegate].findFirst({ where, select: { [entity.primaryKey[0]]: true } });
            if (existing) {
              const { ...data } = row;
              await tx[entity.delegate].updateMany({ where, data });
            } else {
              await tx[entity.delegate].create({ data: row }).catch(() => undefined);
            }
          }
        }
        for (const secret of payload.secrets) {
          const entity = ENTITY_BY_NAME.get(secret.table);
          if (!entity) continue;
          await tx[entity.delegate].updateMany({
            where: secret.pk,
            data: { [secret.field]: this.encryption.encrypt(secret.value) },
          });
        }
      },
      { timeout: 10 * 60 * 1000, maxWait: 30_000 },
    );
  }

  // --------------------------------------------------------- janitor

  async janitor(): Promise<void> {
    const sessions = await this.db.migrationSession.findMany({
      where: { direction: 'source', state: { notIn: SOURCE_TERMINAL } },
    });
    for (const s of sessions) await this.expireIfNeeded(s);
    await this.activeFreeze(); // enforces freeze hard timeout
    // Snapshot retention (§12): delete expired snapshot packages.
    const jobs = [
      ...(await this.db.migrationImport.findMany({ where: { snapshotBackupId: { not: null } } })),
      ...(await this.db.migrationSession.findMany({ where: { snapshotBackupId: { not: null } } })),
    ];
    for (const job of jobs) {
      const snapshot = (job.result as any)?.snapshot;
      if (snapshot?.expiresAt && new Date(snapshot.expiresAt).getTime() < Date.now()) {
        await rm(job.snapshotBackupId, { force: true }).catch(() => undefined);
        const model = 'filename' in job ? this.db.migrationImport : this.db.migrationSession;
        await model
          .update({ where: { id: job.id }, data: { snapshotBackupId: null } })
          .catch(() => undefined);
        await this.audit('migration.snapshot.expired', 'system', job.migrationId ?? job.id);
      }
    }
  }
}

export function parseMigrationUrl(url: string): {
  baseUrl: string;
  code: string;
  sessionIdHint: string | null;
} {
  const parsed = new URL(url);
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  const code = fragment.get('code') || parsed.searchParams.get('code') || '';
  if (!code.startsWith('ecomig_')) {
    throw migError.codeInvalid();
  }
  const sessionMatch = parsed.pathname.match(/sessions\/([0-9a-f-]{36})/i);
  return {
    baseUrl: `${parsed.protocol}//${parsed.host}`,
    code,
    sessionIdHint: sessionMatch?.[1] ?? null,
  };
}

export function isPrivateIp(ip: string): boolean {
  if (ip === '::1' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Count complete frames in a buffer that may start with package header. */
export function countFramesInBuffer(buf: Buffer): number {
  let offset = 0;
  if (buf.subarray(0, 8).toString('ascii') === 'ECOMIG01') {
    offset = 12 + buf.readUInt32BE(8);
  }
  let count = 0;
  while (offset + 30 <= buf.length) {
    const plaintextLen = buf.readUInt32BE(offset + 14);
    const frameLen = 30 + plaintextLen + 16;
    if (offset + frameLen > buf.length) break;
    offset += frameLen;
    count++;
  }
  return count;
}
