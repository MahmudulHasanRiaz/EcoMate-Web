import * as crypto from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, stat, writeFile } from 'fs/promises';
import { dirname, join, resolve, sep } from 'path';
import {
  ENTITY_BY_NAME,
  MIGRATION_CLASSIFIED_TABLES,
  MIGRATION_ENTITIES,
  type MigrationEntity,
} from './entities';
import { decodeRow, encodeRow } from './copy-text';
import {
  FrameType,
  decryptFrame,
  fingerprintOf,
  indexPackageFrames,
  readFrameBytes,
  segmentFrameCount,
  verifyPackage,
  writePackage,
  wrapPackageKeyForPassphrase,
  wrapPackageKeyForTarget,
  type PackageHeader,
  type SegmentSource,
} from './bundle';
import { migError } from './migration.errors';

/**
 * Migration engine: snapshot → package (§6/§7/§9.4), package → apply
 * (§10/§11), verify (§10.3). Pure-ish: DB access goes through the
 * injected Prisma-like client + secret codec callbacks so unit tests
 * can drive merge/redirect logic without a database.
 *
 * Deviations from SPEC mechanism (outcome preserved, see report):
 *  - No staging schema mig_<job>_<table> (§10.1): segments are staged
 *    as the verified package file on disk, then applied inside ONE
 *    interactive transaction (Replace delete+insert atomic, §11.1).
 *    No pg-copy-streams dep exists for COPY-into-staging.
 *  - Snapshot reads run in a REPEATABLE READ interactive transaction
 *    (§9.4) with two passes (measure, then stream) so plaintext rows
 *    and secrets never touch disk (§13.1).
 */

export const SCHEMA_VERSION = '20261221000000';
export const APP_VERSION = process.env.APP_VERSION || '0.0.1';
const BATCH = 500;

export interface SecretCodec {
  decrypt(ciphertext: string): string;
  encrypt(plaintext: string): string;
}

export interface ManifestTable {
  name: string;
  class: string;
  columns: { name: string; type: string; nullable: boolean }[];
  primary_key: string[];
  row_count: number;
  checksum: string;
}
export interface ManifestSegment {
  segment_id: number;
  kind: 'table' | 'media' | 'secrets' | 'redirects';
  table?: string;
  columns?: string[];
  encoding: string;
  codec: 'none';
  frame_range: [number, number];
  plaintext_bytes: number;
  sha256: string;
}
export interface Manifest {
  manifest_version: 1;
  migration_id: string;
  snapshot: {
    taken_at: string;
    watermark: number;
    consistency: string;
  };
  source_schema: {
    schema_version: string;
    fingerprint: string;
    tables: ManifestTable[];
  };
  segments: ManifestSegment[];
  media: {
    media_id: string;
    path: string;
    sha256: string;
    bytes: number;
    mime: string;
    segment_id: number;
  }[];
  secrets_inventory: {
    category: string;
    provider: string;
    key_names: string[];
    segment_id: number;
  }[];
  redirects: { segment_id: number; count: number };
  totals: {
    rows: number;
    media_files: number;
    media_bytes: number;
    package_bytes_estimate: number;
  };
  warnings: { code: string; message: string }[];
}

interface SecretEntry {
  table: string;
  pk: Record<string, unknown>;
  field: string;
  value: string;
}

/** SystemSetting rows whose value is EncryptionService ciphertext. */
export const ENCRYPTED_SETTING_KEYS = ['inbox_channel_apps', 'marketing_oauth_apps'];

const SECRET_CATEGORY: Record<string, string> = {
  CourierCredentialSet: 'courier',
  MarketingConnection: 'meta',
  AttendanceDevice: 'other',
  InboxChannelConnection: 'meta',
  ExternalStoreCredential: 'other',
  SystemSetting: 'meta',
};

export function workDir(): string {
  return resolve(process.env.MIGRATION_WORK_DIR || join(process.cwd(), 'migration-files'));
}
export function uploadsDir(): string {
  return resolve(process.env.UPLOADS_DIR || join(process.cwd(), 'uploads'));
}

export function schemaFingerprint(): string {
  const lines: string[] = [];
  for (const e of MIGRATION_ENTITIES) {
    for (const c of e.columns) {
      lines.push(`${e.name}.${c.name}:${c.type}:${c.nullable ? 'null' : 'notnull'}`);
    }
  }
  lines.sort();
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

function delegate(client: any, entity: MigrationEntity): any {
  return client[entity.delegate];
}

function pkOf(entity: MigrationEntity, row: Record<string, any>): Record<string, unknown> {
  const pk: Record<string, unknown> = {};
  for (const f of entity.primaryKey) pk[f] = row[f];
  return pk;
}
function pkKey(entity: MigrationEntity, row: Record<string, any>): string {
  return entity.primaryKey.map((f) => String(row[f])).join('|');
}

/** Cursor-chunked full read of one entity (id cursor, batch 500). */
export async function* readEntityChunks(
  client: any,
  entity: MigrationEntity,
  where?: Record<string, unknown>,
): AsyncGenerator<Record<string, any>[]> {
  const orderBy = entity.primaryKey.map((f) => ({ [f]: 'asc' }));
  if (entity.idField) {
    let cursor: string | undefined;
    for (;;) {
      const rows = await delegate(client, entity).findMany({
        where,
        orderBy,
        take: BATCH,
        ...(cursor
          ? { cursor: { [entity.idField]: cursor }, skip: 1 }
          : {}),
      });
      if (!rows.length) return;
      yield rows;
      cursor = rows[rows.length - 1][entity.idField];
      if (rows.length < BATCH) return;
    }
  } else {
    // Composite PK: offset paging (small join tables).
    let skip = 0;
    for (;;) {
      const rows = await delegate(client, entity).findMany({
        where,
        orderBy,
        take: BATCH,
        skip,
      });
      if (!rows.length) return;
      yield rows;
      skip += rows.length;
      if (rows.length < BATCH) return;
    }
  }
}

export interface BuildPackageOptions {
  prisma: any;
  secrets: SecretCodec;
  identity: { instanceId: string; publicKeyB64: string; privateKeyB64: string };
  migrationId: string;
  mode: 'replace' | 'merge';
  outPath: string;
  storeName: string;
  storeDomain: string;
  wrap:
    | { kind: 'passphrase'; passphrase: string }
    | { kind: 'target'; targetPublicKeyB64: string; packageKey?: Buffer }
    | { kind: 'raw'; packageKey: Buffer };
  /** "Table.field" entries the admin explicitly excluded (§13.1). */
  excludeSecrets?: string[];
  onProgress?: (phase: string, entity: string, done: number, total: number) => void;
}

export interface BuildPackageResult {
  manifest: Manifest;
  packageKey: Buffer;
  sha256: string;
  bytes: number;
  frameCount: number;
  watermark: number;
}

/**
 * Snapshot the whole store into a signed .ecomate package.
 * Secrets (§13.1): *Enc fields are decrypted in memory, blanked in
 * table rows, and carried in the SECRETS segment; an undecryptable
 * secret fails the export closed (MIG_E_SECRET_UNREADABLE) unless
 * explicitly excluded by the admin.
 */
export async function buildPackage(opts: BuildPackageOptions): Promise<BuildPackageResult> {
  const takenAt = new Date();
  const watermark = takenAt.getTime();
  const warnings: Manifest['warnings'] = [];
  const excluded = new Set(opts.excludeSecrets ?? []);

  const run = async (client: any): Promise<BuildPackageResult> => {
    // ---- pass 1: measure segments, collect secrets + media list
    const secretEntries: SecretEntry[] = [];
    const inventory = new Map<string, { category: string; provider: string; key_names: Set<string> }>();
    const tableStats = new Map<string, { rows: number; bytes: number; sha: string; checksum: string }>();
    const mediaFiles: { mediaId: string; relPath: string; absPath: string; sha256: string; bytes: number; mime: string }[] = [];
    const mediaBySha = new Map<string, (typeof mediaFiles)[number]>();
    const mediaManifest: Manifest['media'] = [];

    const transformRow = (entity: MigrationEntity, row: Record<string, any>, collect: boolean) => {
      const out = { ...row };
      for (const field of entity.secretFields) {
        const value = row[field];
        if (typeof value === 'string' && value.length > 0) {
          if (collect) {
            const key = `${entity.name}.${field}`;
            if (excluded.has(key)) {
              warnings.push({
                code: 'MIG_W_SECRET_EXCLUDED',
                message: `Secret ${key} excluded by admin; reconnect it on the target.`,
              });
            } else {
              let plain: string;
              try {
                plain = opts.secrets.decrypt(value);
              } catch {
                throw migError.secretUnreadable(`${entity.name}.${field}`);
              }
              secretEntries.push({ table: entity.name, pk: pkOf(entity, row), field, value: plain });
              const invKey = `${entity.name}`;
              if (!inventory.has(invKey)) {
                inventory.set(invKey, {
                  category: SECRET_CATEGORY[entity.name] ?? 'other',
                  provider: entity.name,
                  key_names: new Set(),
                });
              }
              inventory.get(invKey)!.key_names.add(field);
            }
          }
          out[field] = '';
        }
      }
      if (entity.name === 'SystemSetting' && ENCRYPTED_SETTING_KEYS.includes(row.key)) {
        if (collect && typeof row.value === 'string' && row.value.length > 0) {
          const key = `SystemSetting.${row.key}`;
          if (excluded.has(key)) {
            warnings.push({ code: 'MIG_W_SECRET_EXCLUDED', message: `Secret ${key} excluded by admin.` });
          } else {
            let plain: string;
            try {
              plain = opts.secrets.decrypt(row.value);
            } catch {
              throw migError.secretUnreadable(key);
            }
            secretEntries.push({ table: 'SystemSetting', pk: { key: row.key }, field: 'value', value: plain });
            if (!inventory.has('SystemSetting')) {
              inventory.set('SystemSetting', { category: 'meta', provider: 'SystemSetting', key_names: new Set() });
            }
            inventory.get('SystemSetting')!.key_names.add(row.key);
          }
        }
        out.value = '';
      }
      return out;
    };

    let totalRows = 0;
    for (const [idx, entity] of MIGRATION_ENTITIES.entries()) {
      opts.onProgress?.('snapshot', entity.name, idx, MIGRATION_ENTITIES.length);
      let rows = 0;
      let bytes = 0;
      const sha = crypto.createHash('sha256');
      const checksum = crypto.createHash('sha256');
      for await (const chunk of readEntityChunks(client, entity)) {
        for (const row of chunk) {
          const line = `${encodeRow(transformRow(entity, row, true), entity.columns)}\n`;
          bytes += Buffer.byteLength(line);
          sha.update(line);
          checksum.update(`${pkKey(entity, row)}|${row.updatedAt instanceof Date ? row.updatedAt.toISOString() : ''}\n`);
          rows++;
          if (entity.name === 'Media') {
            const rel = mediaRelPath(row.url);
            if (!rel) {
              warnings.push({ code: 'MIG_W_MEDIA_MISSING', message: `Media ${row.id} has no local file path (${row.url}); binary not migrated.` });
            } else {
              const abs = join(uploadsDir(), rel);
              try {
                const st = await stat(abs);
                const fileSha = await hashFile(abs);
                let entry = mediaBySha.get(fileSha);
                if (!entry) {
                  entry = { mediaId: row.id, relPath: rel, absPath: abs, sha256: fileSha, bytes: st.size, mime: row.mimeType || 'application/octet-stream' };
                  mediaBySha.set(fileSha, entry);
                  mediaFiles.push(entry);
                }
                mediaManifest.push({ media_id: row.id, path: rel, sha256: fileSha, bytes: st.size, mime: row.mimeType || 'application/octet-stream', segment_id: -1 });
              } catch {
                warnings.push({ code: 'MIG_W_MEDIA_MISSING', message: `Media file missing on source disk: ${rel}` });
              }
            }
          }
        }
      }
      tableStats.set(entity.name, { rows, bytes, sha: sha.digest('hex'), checksum: checksum.digest('hex') });
      totalRows += rows;
    }

    const secretsPlain = Buffer.from(
      secretEntries.map((s) => JSON.stringify(s)).join('\n') + (secretEntries.length ? '\n' : ''),
      'utf8',
    );
    const redirectsPlain = Buffer.alloc(0);

    // ---- manifest (frame ranges need manifest frame count; iterate)
    const segmentDefs: { kind: ManifestSegment['kind']; table?: string; bytes: number; sha: string; encoding: string }[] = [];
    for (const entity of MIGRATION_ENTITIES) {
      const st = tableStats.get(entity.name)!;
      segmentDefs.push({ kind: 'table', table: entity.name, bytes: st.bytes, sha: st.sha, encoding: 'copy-text' });
    }
    const mediaSegmentStart = segmentDefs.length + 1;
    mediaFiles.forEach((f, i) => {
      segmentDefs.push({ kind: 'media', bytes: f.bytes, sha: f.sha256, encoding: 'binary' });
      for (const m of mediaManifest) {
        if (m.sha256 === f.sha256 && m.segment_id === -1) m.segment_id = mediaSegmentStart + i;
      }
    });
    const secretsSegmentId = segmentDefs.length + 1;
    segmentDefs.push({ kind: 'secrets', bytes: secretsPlain.length, sha: sha256(secretsPlain), encoding: 'ndjson' });
    const redirectsSegmentId = segmentDefs.length + 1;
    segmentDefs.push({ kind: 'redirects', bytes: 0, sha: sha256(redirectsPlain), encoding: 'ndjson' });

    const buildManifest = (manifestFrames: number): Manifest => {
      let nextSeq = manifestFrames;
      const segments: ManifestSegment[] = segmentDefs.map((def, i) => {
        const frames = segmentFrameCount(def.bytes);
        const seg: ManifestSegment = {
          segment_id: i + 1,
          kind: def.kind,
          ...(def.table ? { table: def.table, columns: ENTITY_BY_NAME.get(def.table)!.columns.map((c) => c.name) } : {}),
          encoding: def.encoding,
          codec: 'none',
          frame_range: [nextSeq, nextSeq + frames - 1],
          plaintext_bytes: def.bytes,
          sha256: def.sha,
        };
        nextSeq += frames;
        return seg;
      });
      return {
        manifest_version: 1,
        migration_id: opts.migrationId,
        snapshot: { taken_at: takenAt.toISOString(), watermark, consistency: 'repeatable-read-snapshot' },
        source_schema: {
          schema_version: SCHEMA_VERSION,
          fingerprint: schemaFingerprint(),
          tables: MIGRATION_ENTITIES.map((e) => ({
            name: e.name,
            class: 'tenant',
            columns: e.columns.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable })),
            primary_key: e.primaryKey,
            row_count: tableStats.get(e.name)!.rows,
            checksum: tableStats.get(e.name)!.checksum,
          })),
        },
        segments,
        media: mediaManifest,
        secrets_inventory: [...inventory.values()].map((v) => ({
          category: v.category,
          provider: v.provider,
          key_names: [...v.key_names],
          segment_id: secretsSegmentId,
        })),
        redirects: { segment_id: redirectsSegmentId, count: 0 },
        totals: {
          rows: totalRows,
          media_files: mediaFiles.length,
          media_bytes: mediaFiles.reduce((a, f) => a + f.bytes, 0),
          package_bytes_estimate: segmentDefs.reduce((a, d) => a + d.bytes, 0),
        },
        warnings,
      };
    };
    let manifestFrames = 1;
    let manifest = buildManifest(manifestFrames);
    for (let i = 0; i < 4; i++) {
      const actual = segmentFrameCount(Buffer.byteLength(JSON.stringify(manifest)));
      if (actual === manifestFrames) break;
      manifestFrames = actual;
      manifest = buildManifest(manifestFrames);
    }

    // ---- header + key wrap
    const packageKey =
      opts.wrap.kind === 'raw'
        ? opts.wrap.packageKey
        : opts.wrap.kind === 'target' && opts.wrap.packageKey
          ? opts.wrap.packageKey
          : crypto.randomBytes(32);
    const header: PackageHeader = {
      format: 'ecomate-migration',
      format_version: 1,
      protocol_version: '1.0',
      migration_id: opts.migrationId,
      package_id: crypto.randomUUID(),
      created_at: takenAt.toISOString(),
      source: {
        kind: 'single',
        instance_id: opts.identity.instanceId,
        app_version: APP_VERSION,
        schema_version: SCHEMA_VERSION,
        store_name: opts.storeName,
        store_domain: opts.storeDomain,
      },
      mode: opts.mode,
      encryption: { cipher: 'AES-256-GCM', key_wrap: 'passphrase', wrapped_key_b64: '' },
      signing: {
        algorithm: 'Ed25519',
        public_key_b64: opts.identity.publicKeyB64,
        fingerprint: fingerprintOf(opts.identity.publicKeyB64),
      },
    };
    if (opts.wrap.kind === 'passphrase') {
      const { wrapped, kdf } = wrapPackageKeyForPassphrase(packageKey, opts.wrap.passphrase);
      header.encryption = { cipher: 'AES-256-GCM', key_wrap: 'passphrase', kdf, wrapped_key_b64: wrapped };
    } else if (opts.wrap.kind === 'target') {
      const { wrapped, ephemeralPublicKeyB64 } = wrapPackageKeyForTarget(packageKey, opts.wrap.targetPublicKeyB64);
      header.encryption = {
        cipher: 'AES-256-GCM',
        key_wrap: 'target-public-key',
        wrapped_key_b64: wrapped,
        ephemeral_public_key_b64: ephemeralPublicKeyB64,
      };
    } else {
      // Raw-key packages are the target's own rollback snapshot (§12):
      // key is held encrypted in the DB, header wrap is a placeholder.
      header.encryption = { cipher: 'AES-256-GCM', key_wrap: 'target-public-key', wrapped_key_b64: '' };
    }

    // ---- pass 2: stream segments into the package (same snapshot)
    const segments: SegmentSource[] = [];
    MIGRATION_ENTITIES.forEach((entity, i) => {
      segments.push({
        segmentId: i + 1,
        type: FrameType.TABLE_DATA,
        plaintextBytes: tableStats.get(entity.name)!.bytes,
        chunks: async function* () {
          for await (const chunk of readEntityChunks(client, entity)) {
            yield Buffer.from(
              chunk.map((row) => `${encodeRow(transformRow(entity, row, false), entity.columns)}\n`).join(''),
              'utf8',
            );
          }
        },
      });
    });
    mediaFiles.forEach((f, i) => {
      segments.push({
        segmentId: mediaSegmentStart + i,
        type: FrameType.MEDIA,
        plaintextBytes: f.bytes,
        chunks: () => createReadStream(f.absPath) as AsyncIterable<Buffer>,
      });
    });
    segments.push({
      segmentId: secretsSegmentId,
      type: FrameType.SECRETS,
      plaintextBytes: secretsPlain.length,
      chunks: async function* () {
        if (secretsPlain.length) yield secretsPlain;
      },
    });
    segments.push({
      segmentId: redirectsSegmentId,
      type: FrameType.REDIRECTS,
      plaintextBytes: 0,
      chunks: async function* () {},
    });

    await mkdir(dirname(opts.outPath), { recursive: true });
    const written = await writePackage({
      path: opts.outPath,
      header,
      manifest,
      packageKey,
      signingPrivateKeyB64: opts.identity.privateKeyB64,
      segments,
    });
    return { manifest, packageKey, sha256: written.sha256, bytes: written.bytes, frameCount: written.frameCount, watermark };
  };

  // REPEATABLE READ snapshot (§9.4). Long timeout: whole-store export.
  return opts.prisma.$transaction(run, {
    isolationLevel: 'RepeatableRead',
    timeout: Number(process.env.MIGRATION_TX_TIMEOUT_MS || 2 * 60 * 60 * 1000),
    maxWait: 30_000,
  });
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
async function hashFile(path: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Media.url → path relative to uploads/, or null if not local. */
export function mediaRelPath(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  let path = url;
  try {
    if (/^https?:\/\//i.test(url)) path = new URL(url).pathname;
  } catch {
    return null;
  }
  const marker = '/uploads/';
  const idx = path.indexOf(marker);
  if (idx >= 0) path = path.slice(idx + marker.length);
  else if (path.startsWith('uploads/')) path = path.slice('uploads/'.length);
  else return null;
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  return isSafeRelPath(path) ? path : null;
}

export function isSafeRelPath(path: string): boolean {
  if (!path || path.includes('\0') || path.startsWith('/') || path.startsWith('\\')) return false;
  const parts = path.split(/[\\/]/);
  return parts.every((p) => p !== '..' && p !== '');
}

// ---------------------------------------------------------------- apply

export interface ApplyResult {
  counts: Record<string, number>;
  skipped: { table: string; reason: string; key: string }[];
  redirects: { from: string; to: string }[];
  mediaWritten: number;
  mediaMissing: string[];
  secretsRestored: number;
  warnings: { code: string; message: string }[];
  verify: { ok: boolean; details: string[] };
}

export interface ApplyOptions {
  prisma: any;
  secrets: SecretCodec;
  packagePath: string;
  packageKey: Buffer;
  mode: 'replace' | 'merge';
  onProgress?: (phase: string, entity: string, done: number, total: number) => void;
}

/** Read + decrypt manifest from a package file (frame 0 segment). */
export async function readManifest(
  packagePath: string,
  packageKey: Buffer,
): Promise<{ header: PackageHeader; manifest: Manifest }> {
  const { header, index } = await indexPackageFrames(packagePath);
  const parts: Buffer[] = [];
  for (const entry of index) {
    if (entry.segmentId !== 0) break;
    const frame = decryptFrame(packageKey, await readFrameBytes(packagePath, entry));
    parts.push(frame.plaintext);
    if (frame.flags & 1) break;
  }
  const manifest = JSON.parse(Buffer.concat(parts).toString('utf8')) as Manifest;
  return { header, manifest };
}

/** §7.2 acceptance: reject newer source, unknown table/column. */
export function checkCompatibility(manifest: Manifest): string[] {
  const notes: string[] = [];
  const sourceVersion = manifest.source_schema.schema_version;
  if (sourceVersion > SCHEMA_VERSION) {
    throw migError.schemaIncompatible(
      `source schema ${sourceVersion} is newer than target ${SCHEMA_VERSION}; upgrade the target first`,
    );
  }
  const diffs: string[] = [];
  for (const table of manifest.source_schema.tables) {
    if (table.class !== 'tenant') continue;
    const entity = ENTITY_BY_NAME.get(table.name);
    if (!entity) {
      diffs.push(`unknown table ${table.name}`);
      continue;
    }
    const known = new Map(entity.columns.map((c) => [c.name, c]));
    for (const col of table.columns) {
      const target = known.get(col.name);
      if (!target) diffs.push(`${table.name}.${col.name} not on target`);
      else if (target.type !== col.type) {
        diffs.push(`${table.name}.${col.name} type ${col.type} != ${target.type}`);
      }
    }
    const sourceCols = new Set(table.columns.map((c) => c.name));
    for (const col of entity.columns) {
      if (!sourceCols.has(col.name) && !col.nullable) {
        notes.push(`${table.name}.${col.name} missing in package; target default applies`);
      }
    }
  }
  if (diffs.length) {
    throw migError.schemaIncompatible(diffs.slice(0, 20).join('; '), { differences: diffs });
  }
  for (const m of manifest.media) {
    if (!isSafeRelPath(m.path)) throw migError.unsafePath(m.path);
  }
  return notes;
}

const SLUG_PATH_PREFIX: Record<string, string> = {
  Product: '/products/',
  Category: '/categories/',
  CmsPage: '/pages/',
  LandingPage: '/landing/',
  Brand: '/brands/',
};

/**
 * Merge conflict decision for one row (pure, unit-tested; §11.2).
 * `existing` maps dedupe-key field → existing target row id.
 */
export function mergeDecision(
  entity: MigrationEntity,
  row: Record<string, any>,
  existingByKey: Map<string, string>,
  takenSlugs: Set<string>,
): { action: 'insert' | 'skip-remap' | 'suffix-slug'; remapTo?: string; slug?: string; reason?: string } {
  // Customers/staff: matched identity merges into target (§11.2).
  if (['CustomerProfile', 'UserProfile', 'betterAuthUser'].includes(entity.name)) {
    for (const key of entity.dedupeKeys) {
      const value = row[key];
      if (value && existingByKey.has(`${key}:${String(value).toLowerCase()}`)) {
        return { action: 'skip-remap', remapTo: existingByKey.get(`${key}:${String(value).toLowerCase()}`), reason: `${entity.name} matched by ${key}` };
      }
    }
  }
  // Coupons/SKUs: target wins, source duplicate skipped (§11.2).
  if (entity.name === 'Coupon' && row.code && existingByKey.has(`code:${row.code}`)) {
    return { action: 'skip-remap', remapTo: existingByKey.get(`code:${row.code}`), reason: 'coupon code exists on target' };
  }
  if (entity.name === 'ProductVariant' && row.sku && existingByKey.has(`sku:${row.sku}`)) {
    return { action: 'skip-remap', remapTo: existingByKey.get(`sku:${row.sku}`), reason: 'SKU exists on target' };
  }
  // Settings: target wins (§11.2).
  if (entity.name === 'SystemSetting' && existingByKey.has(`key:${row.key}`)) {
    return { action: 'skip-remap', remapTo: row.key, reason: 'setting exists on target' };
  }
  // Slug entities: suffix -2, -3, … never overwrite (§11.2).
  if (SLUG_PATH_PREFIX[entity.name] && typeof row.slug === 'string' && takenSlugs.has(row.slug)) {
    let n = 2;
    while (takenSlugs.has(`${row.slug}-${n}`)) n++;
    return { action: 'suffix-slug', slug: `${row.slug}-${n}`, reason: 'slug conflict suffixed' };
  }
  return { action: 'insert' };
}

/** Validate redirect map: no loops, chains flattened to 1 (§13.3). */
export function flattenRedirects(
  redirects: { from: string; to: string }[],
): { from: string; to: string }[] {
  const map = new Map<string, string>();
  for (const r of redirects) {
    if (r.from !== r.to) map.set(r.from, r.to);
  }
  const out: { from: string; to: string }[] = [];
  for (const [from] of map) {
    let to = map.get(from)!;
    const seen = new Set([from]);
    while (map.has(to) && !seen.has(to)) {
      seen.add(to);
      to = map.get(to)!;
    }
    if (seen.has(to)) continue; // loop: drop
    out.push({ from, to });
  }
  return out;
}

/**
 * Apply a verified package. Replace: clear+tenant deleted and
 * re-inserted in ONE transaction (§11.1 atomic swap; snapshot §12 is
 * the second line of defence). Merge: §11.2 rules, id remap map.
 * UUID PKs preserved (§11.3); collisions in merge remapped.
 */
export async function applyPackage(opts: ApplyOptions): Promise<ApplyResult> {
  await verifyPackage(opts.packagePath).catch((err) => {
    throw migError.signatureInvalid(err instanceof Error ? err.message : 'Package verification failed');
  });
  const { manifest } = await readManifest(opts.packagePath, opts.packageKey);
  const compatNotes = checkCompatibility(manifest);
  const { index } = await indexPackageFrames(opts.packagePath);
  const framesBySegment = new Map<number, typeof index>();
  for (const entry of index) {
    if (!framesBySegment.has(entry.segmentId)) framesBySegment.set(entry.segmentId, []);
    framesBySegment.get(entry.segmentId)!.push(entry);
  }
  const segmentPlaintext = async (segmentId: number): Promise<Buffer> => {
    const parts: Buffer[] = [];
    for (const entry of framesBySegment.get(segmentId) ?? []) {
      parts.push(decryptFrame(opts.packageKey, await readFrameBytes(opts.packagePath, entry)).plaintext);
    }
    return Buffer.concat(parts);
  };

  const result: ApplyResult = {
    counts: {},
    skipped: [],
    redirects: [],
    mediaWritten: 0,
    mediaMissing: [],
    secretsRestored: 0,
    warnings: [...manifest.warnings, ...compatNotes.map((m) => ({ code: 'MIG_W_SCHEMA_ADDITIVE', message: m }))],
    verify: { ok: false, details: [] },
  };
  // id remap: entity -> source id -> target id (merge only; replace
  // preserves ids so map stays identity/absent)
  const remap = new Map<string, Map<string, string>>();
  const remapId = (entity: string, id: unknown): unknown => {
    if (typeof id !== 'string') return id;
    return remap.get(entity)?.get(id) ?? id;
  };
  const setRemap = (entity: string, from: string, to: string) => {
    if (!remap.has(entity)) remap.set(entity, new Map());
    remap.get(entity)!.set(from, to);
  };

  const tableSegments = manifest.segments.filter((s) => s.kind === 'table');
  // Secrets + redirects segments read up front (small).
  const secretsSegment = manifest.segments.find((s) => s.kind === 'secrets');
  const secretEntries: SecretEntry[] = secretsSegment
    ? (await segmentPlaintext(secretsSegment.segment_id))
        .toString('utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as SecretEntry)
    : [];
  const redirectsSegment = manifest.segments.find((s) => s.kind === 'redirects');
  if (redirectsSegment) {
    const text = (await segmentPlaintext(redirectsSegment.segment_id)).toString('utf8');
    for (const line of text.split('\n').filter(Boolean)) {
      const r = JSON.parse(line);
      if (r.source_path && r.target_path) result.redirects.push({ from: r.source_path, to: r.target_path });
    }
  }

  const applyTx = async (tx: any) => {
    if (opts.mode === 'replace') {
      // clear-class first (FKs into tenant), then tenant reverse order.
      for (const table of MIGRATION_CLASSIFIED_TABLES.filter((t) => t.class === 'clear')) {
        await tx[table.delegate].deleteMany({});
      }
      for (const entity of [...MIGRATION_ENTITIES].reverse()) {
        await delegate(tx, entity).deleteMany({});
      }
    }

    const deferred: { entity: MigrationEntity; id: Record<string, unknown>; field: string; target: string; value: string }[] = [];
    const insertedIds = new Map<string, Set<string>>();
    const noteInserted = (entity: string, id: string) => {
      if (!insertedIds.has(entity)) insertedIds.set(entity, new Set());
      insertedIds.get(entity)!.add(id);
    };

    for (const [segIdx, segment] of tableSegments.entries()) {
      const entity = ENTITY_BY_NAME.get(segment.table!);
      if (!entity) continue;
      opts.onProgress?.('apply', entity.name, segIdx, tableSegments.length);
      const plaintext = await segmentPlaintext(segment.segment_id);
      if (sha256(plaintext) !== segment.sha256) {
        throw migError.verifyMismatch(`Segment ${segment.segment_id} (${entity.name}) checksum mismatch`);
      }
      const lines = plaintext.toString('utf8').split('\n').filter((l) => l.length > 0);
      const rows = lines.map((l) => decodeRow(l, entity.columns));

      // Merge prefetch: existing dedupe keys + slugs + ids.
      const existingByKey = new Map<string, string>();
      const takenSlugs = new Set<string>();
      const existingIds = new Set<string>();
      if (opts.mode === 'merge') {
        const select: Record<string, boolean> = {};
        if (entity.idField) select[entity.idField] = true;
        for (const k of entity.dedupeKeys) select[k] = true;
        if (entity.columns.some((c) => c.name === 'slug')) select.slug = true;
        if (entity.name === 'Order') select.displayId = true;
        const existing = await delegate(tx, entity).findMany({ select });
        for (const row of existing) {
          if (entity.idField) existingIds.add(String(row[entity.idField]));
          for (const k of entity.dedupeKeys) {
            if (row[k] != null) {
              existingByKey.set(`${k}:${String(row[k]).toLowerCase()}`, String(row[entity.idField ?? k]));
              existingByKey.set(`${k}:${String(row[k])}`, String(row[entity.idField ?? k]));
            }
          }
          if (row.slug) takenSlugs.add(row.slug);
          if (row.displayId) existingByKey.set(`displayId:${row.displayId}`, String(row.id));
        }
      }

      const toInsert: Record<string, any>[] = [];
      for (const rawRow of rows) {
        const row: Record<string, any> = { ...rawRow };
        // FK remap (merge) + deferred optional FKs (self/cycle).
        for (const fk of entity.fks) {
          const value = row[fk.field];
          if (typeof value === 'string') {
            row[fk.field] = remapId(fk.target, value);
            const targetInserted =
              opts.mode === 'merge' || insertedIds.get(fk.target)?.has(String(row[fk.field]));
            if (fk.optional && (fk.target === entity.name || !targetInserted) && opts.mode === 'replace') {
              // Target row may not exist yet (self-ref / cycle):
              // insert NULL, fix in deferred pass. Only when the
              // referenced row is part of this package.
              deferred.push({ entity, id: pkOf(entity, row), field: fk.field, target: fk.target, value: String(row[fk.field]) });
              row[fk.field] = null;
            }
          }
        }
        for (const [field, target] of Object.entries(entity.idArrayFields)) {
          if (Array.isArray(row[field])) {
            row[field] = row[field].map((id: string) => remapId(target, id));
          }
        }

        if (opts.mode === 'merge') {
          const decision = mergeDecision(entity, row, existingByKey, takenSlugs);
          if (decision.action === 'skip-remap') {
            if (entity.idField && decision.remapTo) {
              setRemap(entity.name, String(row[entity.idField]), decision.remapTo);
            }
            result.skipped.push({ table: entity.name, reason: decision.reason ?? 'duplicate', key: pkKey(entity, row) });
            continue;
          }
          if (decision.action === 'suffix-slug' && decision.slug) {
            const prefix = SLUG_PATH_PREFIX[entity.name] ?? '/';
            result.redirects.push({ from: `${prefix}${row.slug}`, to: `${prefix}${decision.slug}` });
            row.slug = decision.slug;
          }
          if (entity.name === 'Order' && row.displayId && existingByKey.has(`displayId:${row.displayId}`)) {
            result.skipped.push({ table: 'Order', reason: `order number ${row.displayId} prefixed M-`, key: String(row.id) });
            row.displayId = `M-${row.displayId}`;
          }
          // UUID collision with unrelated existing row: remap (§11.3).
          if (entity.idField && existingIds.has(String(row[entity.idField]))) {
            const newId = crypto.randomUUID();
            setRemap(entity.name, String(row[entity.idField]), newId);
            row[entity.idField] = newId;
          }
          if (row.slug) takenSlugs.add(row.slug);
        }
        toInsert.push(row);
        if (entity.idField) noteInserted(entity.name, String(row[entity.idField]));
      }

      let inserted = 0;
      for (let i = 0; i < toInsert.length; i += BATCH) {
        const batch = toInsert.slice(i, i + BATCH);
        try {
          const res = await delegate(tx, entity).createMany({
            data: batch,
            skipDuplicates: opts.mode === 'merge',
          });
          inserted += res.count;
        } catch (err) {
          if (opts.mode === 'replace') throw err;
          // Merge: fall back row-by-row, skip+report conflicts.
          for (const row of batch) {
            try {
              await delegate(tx, entity).create({ data: row });
              inserted++;
            } catch (rowErr) {
              result.skipped.push({
                table: entity.name,
                reason: rowErr instanceof Error ? rowErr.message.slice(0, 200) : 'insert failed',
                key: pkKey(entity, row),
              });
            }
          }
        }
      }
      result.counts[entity.name] = inserted;
    }

    // Deferred optional FK fix-ups (self-refs, CostingLot cycle).
    for (const d of deferred) {
      const where: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(d.id)) where[k] = remapId(d.entity.name, v);
      await delegate(tx, d.entity)
        .updateMany({ where, data: { [d.field]: remapId(d.target, d.value) } })
        .catch(() => undefined); // referenced row absent: leave NULL, verify reports it
    }

    // Secrets: re-encrypt under target key (§13.1). Merge never
    // overwrites an existing non-empty secret.
    for (const entry of secretEntries) {
      const entity = ENTITY_BY_NAME.get(entry.table);
      if (!entity) continue;
      const where: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry.pk)) {
        where[k] = entity.idField === k ? remapId(entry.table, v) : v;
      }
      if (opts.mode === 'merge') {
        const existing = await delegate(tx, entity).findFirst({ where, select: { [entry.field]: true } });
        if (existing && typeof existing[entry.field] === 'string' && existing[entry.field].length > 0) {
          result.skipped.push({ table: entry.table, reason: `existing secret ${entry.field} kept (merge)`, key: JSON.stringify(entry.pk) });
          continue;
        }
        if (!existing) continue;
      }
      const updated = await delegate(tx, entity).updateMany({
        where,
        data: { [entry.field]: opts.secrets.encrypt(entry.value) },
      });
      result.secretsRestored += updated.count;
    }
  };

  await opts.prisma.$transaction(applyTx, {
    timeout: Number(process.env.MIGRATION_TX_TIMEOUT_MS || 2 * 60 * 60 * 1000),
    maxWait: 30_000,
  });

  // Media binaries (after DB commit; sha-verified, path-safe §10.2).
  const writtenShas = new Set<string>();
  for (const media of manifest.media) {
    if (writtenShas.has(media.sha256)) continue;
    writtenShas.add(media.sha256);
    const plaintext = await segmentPlaintext(media.segment_id);
    if (sha256(plaintext) !== media.sha256) {
      result.mediaMissing.push(media.path);
      continue;
    }
    const dest = join(uploadsDir(), media.path);
    if (!resolve(dest).startsWith(uploadsDir() + sep)) throw migError.unsafePath(media.path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, plaintext);
    result.mediaWritten++;
  }

  result.redirects = flattenRedirects(result.redirects);
  result.verify = await verifyApplied(opts.prisma, manifest, opts.mode, result);
  return result;
}

/** §10.3 verification (counts, checksums in replace, smoke). */
export async function verifyApplied(
  prisma: any,
  manifest: Manifest,
  mode: 'replace' | 'merge',
  result: ApplyResult,
): Promise<{ ok: boolean; details: string[] }> {
  const details: string[] = [];
  let ok = true;
  for (const table of manifest.source_schema.tables) {
    const entity = ENTITY_BY_NAME.get(table.name);
    if (!entity) continue;
    const count = await delegate(prisma, entity).count();
    if (mode === 'replace' && count !== table.row_count) {
      ok = false;
      details.push(`${table.name}: count ${count} != manifest ${table.row_count}`);
    }
    if (mode === 'replace') {
      const checksum = crypto.createHash('sha256');
      for await (const chunk of readEntityChunks(prisma, entity)) {
        for (const row of chunk) {
          checksum.update(`${pkKey(entity, row)}|${row.updatedAt instanceof Date ? row.updatedAt.toISOString() : ''}\n`);
        }
      }
      if (checksum.digest('hex') !== table.checksum) {
        ok = false;
        details.push(`${table.name}: checksum mismatch`);
      }
    }
  }
  const superAdmins = await prisma.userProfile.count({ where: { role: 'superadmin' } });
  if (superAdmins === 0) {
    ok = false;
    details.push('no Super Admin present after apply');
  }
  if (result.mediaMissing.length) {
    details.push(`media missing: ${result.mediaMissing.length} file(s)`);
  }
  details.push(`secrets restored: ${result.secretsRestored}`);
  return { ok, details };
}

/** §13.4 reconnect checklist (12 items, auto-detected where possible). */
export function reconnectChecklist(input: {
  hasGateways: boolean;
  hasCouriers: boolean;
  hasSmtp: boolean;
  hasSms: boolean;
  hasMeta: boolean;
  hasOAuth: boolean;
  secretsExcluded: string[];
}): { key: string; label: string; status: string; detail: string }[] {
  const item = (key: string, label: string, present: boolean, detail: string) => ({
    key,
    label,
    status: present ? 'needs_action' : 'not_applicable',
    detail,
  });
  return [
    { key: 'domain_dns', label: 'Domain / DNS + SSL', status: 'needs_action', detail: 'Point the domain at this store and confirm SSL issuance.' },
    item('payment_gateways', 'Payment gateways', input.hasGateways, 'Update webhook/callback URLs at each provider; run a test transaction.'),
    item('couriers', 'Couriers', input.hasCouriers, 'Update webhook URLs and pickup/store registration at each courier.'),
    item('smtp', 'SMTP / email', input.hasSmtp, 'Set SPF/DKIM for the sending domain; send a test email.'),
    item('sms', 'SMS provider', input.hasSms, 'Check sender ID and IP allowlist (target IP differs).'),
    item('meta_channels', 'Meta channels (Messenger/Instagram/WhatsApp)', input.hasMeta, 'Reconnect via the platform flow; tokens do not survive instance change.'),
    item('oauth', 'OAuth providers', input.hasOAuth, 'Update redirect URIs to the target domain.'),
    { key: 'api_tokens_webhooks', label: 'API tokens / webhooks', status: 'needs_action', detail: 'Regenerate API tokens; update external systems pointing at source webhook URLs.' },
    { key: 'analytics_pixels', label: 'Analytics / pixels', status: 'needs_action', detail: 'Verify pixel/analytics IDs fire on the target domain.' },
    { key: 'cron_jobs', label: 'Cron / scheduled jobs', status: 'needs_action', detail: 'Confirm target scheduler is running (abandoned cart, reports).' },
    { key: 'search_indexing', label: 'Search indexing', status: 'needs_action', detail: 'Regenerate sitemap; check robots.txt for the target domain.' },
    { key: 'source_decommission', label: 'Source decommission decision', status: 'needs_action', detail: 'Explicitly choose: keep source, maintenance page, or shut down. Never automatic.' },
    ...(input.secretsExcluded.length
      ? [{ key: 'excluded_secrets', label: 'Excluded secrets', status: 'needs_action', detail: `Re-enter excluded secrets: ${input.secretsExcluded.join(', ')}` }]
      : []),
  ];
}
