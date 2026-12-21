import { ENTITY_BY_NAME, MIGRATION_ENTITIES, MIGRATION_CLASSIFIED_TABLES } from './entities';
import { decodeRow, encodeRow } from './copy-text';
import {
  checkCompatibility,
  flattenRedirects,
  isSafeRelPath,
  mediaRelPath,
  mergeDecision,
  type Manifest,
} from './engine';

describe('entity registry', () => {
  it('classifies every model exactly once', () => {
    const names = [
      ...MIGRATION_ENTITIES.map((e) => e.name),
      ...MIGRATION_CLASSIFIED_TABLES.map((t) => t.name),
    ];
    expect(new Set(names).size).toBe(names.length);
    expect(MIGRATION_ENTITIES.length).toBe(189);
  });

  it('excludes licence/session/backup from tenant data; preserve licence', () => {
    const tenant = new Set(MIGRATION_ENTITIES.map((e) => e.name));
    for (const excluded of ['betterAuthSession', 'RefreshToken', 'VerificationToken']) {
      expect(tenant.has(excluded)).toBe(false);
    }
    const preserve = MIGRATION_CLASSIFIED_TABLES.filter((t) => t.class === 'preserve').map((t) => t.name);
    expect(preserve).toContain('LicenseActivation');
    expect(preserve).toContain('BackupJob');
  });

  it('import order respects required FKs', () => {
    const pos = new Map(MIGRATION_ENTITIES.map((e, i) => [e.name, i]));
    for (const entity of MIGRATION_ENTITIES) {
      for (const fk of entity.fks) {
        if (!fk.optional && fk.target !== entity.name) {
          expect(pos.get(fk.target)!).toBeLessThan(pos.get(entity.name)!);
        }
      }
    }
  });

  it('migrates password hashes and MFA, marks encrypted secret fields', () => {
    expect(ENTITY_BY_NAME.get('UserProfile')!.columns.map((c) => c.name)).toContain('password');
    expect(ENTITY_BY_NAME.get('betterAuthAccount')!.columns.map((c) => c.name)).toContain('password');
    expect(ENTITY_BY_NAME.has('betterAuthTwoFactor')).toBe(true);
    expect(ENTITY_BY_NAME.get('CourierCredentialSet')!.secretFields).toContain('apiKeyEnc');
    expect(ENTITY_BY_NAME.get('ExternalStoreCredential')!.secretFields).toContain('credentialsEnc');
  });
});

describe('COPY text codec (§10.1)', () => {
  it('round-trips tricky values', () => {
    const entity = ENTITY_BY_NAME.get('Product')!;
    const row: Record<string, unknown> = {};
    for (const col of entity.columns) row[col.name] = null;
    row.id = 'abc-123';
    row.name = 'Tab\tNew\nLine\\Back "Quote" বাংলা';
    row.slug = 'widget';
    row.basePrice = '1234.50';
    row.createdAt = new Date('2026-12-21T02:32:19.000Z');
    const line = encodeRow(row, entity.columns);
    expect(line.split('\n')).toHaveLength(1);
    const decoded = decodeRow(line, entity.columns);
    expect(decoded.name).toBe(row.name);
    expect(decoded.basePrice).toBe('1234.50');
    expect((decoded.createdAt as Date).toISOString()).toBe('2026-12-21T02:32:19.000Z');
    expect(decoded.description).toBeNull();
  });

  it('round-trips jsonb, boolean, text[]', () => {
    const cols = [
      { name: 'a', dbName: 'a', type: 'jsonb', nullable: true },
      { name: 'b', dbName: 'b', type: 'boolean', nullable: false },
      { name: 'c', dbName: 'c', type: 'text[]', nullable: false },
      { name: 'd', dbName: 'd', type: 'bigint', nullable: true },
    ];
    const row = { a: { x: [1, 'two\t'] }, b: true, c: ['one', 'tw,o', 'th"ree'], d: '9007199254740993' };
    const decoded = decodeRow(encodeRow(row, cols), cols);
    expect(decoded).toEqual(row);
  });
});

describe('merge rules (§11.2)', () => {
  it('customer dedupe by phone, then email (case-insensitive)', () => {
    const entity = ENTITY_BY_NAME.get('CustomerProfile')!;
    const existing = new Map([
      ['phone:01712345678', 'cust-1'],
      ['email:a@b.com', 'cust-2'],
    ]);
    expect(
      mergeDecision(entity, { phone: '01712345678', email: 'x@y.com' }, existing, new Set()),
    ).toMatchObject({ action: 'skip-remap', remapTo: 'cust-1' });
    expect(
      mergeDecision(entity, { phone: '01999999999', email: 'A@B.com' }, existing, new Set()),
    ).toMatchObject({ action: 'skip-remap', remapTo: 'cust-2' });
    expect(
      mergeDecision(entity, { phone: '01999999999', email: 'new@b.com' }, existing, new Set()).action,
    ).toBe('insert');
  });

  it('SKU and coupon: target wins, source skipped+remapped', () => {
    const variant = ENTITY_BY_NAME.get('ProductVariant')!;
    expect(
      mergeDecision(variant, { sku: 'SKU-1' }, new Map([['sku:SKU-1', 'var-1']]), new Set()),
    ).toMatchObject({ action: 'skip-remap', remapTo: 'var-1' });
    const coupon = ENTITY_BY_NAME.get('Coupon')!;
    expect(
      mergeDecision(coupon, { code: 'EID10' }, new Map([['code:EID10', 'cpn-1']]), new Set()),
    ).toMatchObject({ action: 'skip-remap', remapTo: 'cpn-1' });
  });

  it('slug conflict suffixes -2, -3', () => {
    const product = ENTITY_BY_NAME.get('Product')!;
    const taken = new Set(['widget', 'widget-2']);
    expect(mergeDecision(product, { slug: 'widget' }, new Map(), taken)).toMatchObject({
      action: 'suffix-slug',
      slug: 'widget-3',
    });
  });

  it('settings: target wins', () => {
    const setting = ENTITY_BY_NAME.get('SystemSetting')!;
    expect(
      mergeDecision(setting, { key: 'store_name' }, new Map([['key:store_name', 'store_name']]), new Set())
        .action,
    ).toBe('skip-remap');
  });
});

describe('redirect map (§13.3)', () => {
  it('flattens chains and drops loops', () => {
    const out = flattenRedirects([
      { from: '/a', to: '/b' },
      { from: '/b', to: '/c' },
      { from: '/x', to: '/y' },
      { from: '/y', to: '/x' },
      { from: '/same', to: '/same' },
    ]);
    expect(out).toContainEqual({ from: '/a', to: '/c' });
    expect(out.find((r) => r.from === '/x')).toBeUndefined();
    expect(out.find((r) => r.from === '/same')).toBeUndefined();
  });
});

describe('media path safety (§10.2)', () => {
  it('rejects traversal and absolute paths', () => {
    expect(isSafeRelPath('../etc/passwd')).toBe(false);
    expect(isSafeRelPath('/etc/passwd')).toBe(false);
    expect(isSafeRelPath('products/../../secret')).toBe(false);
    expect(isSafeRelPath('products/2026/img.jpg')).toBe(true);
  });

  it('extracts uploads-relative path from urls', () => {
    expect(mediaRelPath('/uploads/products/a.jpg')).toBe('products/a.jpg');
    expect(mediaRelPath('https://cdn.example.com/uploads/products/a.jpg')).toBe('products/a.jpg');
    expect(mediaRelPath('https://images.other.com/a.jpg')).toBeNull();
  });
});

describe('schema compatibility (§7.2)', () => {
  const baseManifest = (): Manifest =>
    ({
      manifest_version: 1,
      migration_id: 'm',
      snapshot: { taken_at: '', watermark: 0, consistency: '' },
      source_schema: { schema_version: '20261221000000', fingerprint: '', tables: [] },
      segments: [],
      media: [],
      secrets_inventory: [],
      redirects: { segment_id: 0, count: 0 },
      totals: { rows: 0, media_files: 0, media_bytes: 0, package_bytes_estimate: 0 },
      warnings: [],
    }) as Manifest;

  it('rejects newer source schema', () => {
    const manifest = baseManifest();
    manifest.source_schema.schema_version = '20270101000000';
    expect(() => checkCompatibility(manifest)).toThrow(/newer/);
  });

  it('rejects unknown table and unsafe media path', () => {
    const manifest = baseManifest();
    manifest.source_schema.tables.push({
      name: 'NopeTable',
      class: 'tenant',
      columns: [],
      primary_key: ['id'],
      row_count: 0,
      checksum: '',
    });
    expect(() => checkCompatibility(manifest)).toThrow(/unknown table/);
    const manifest2 = baseManifest();
    manifest2.media.push({
      media_id: '1',
      path: '../escape.jpg',
      sha256: '',
      bytes: 1,
      mime: 'image/jpeg',
      segment_id: 1,
    });
    expect(() => checkCompatibility(manifest2)).toThrow(/Unsafe media path/);
  });
});
