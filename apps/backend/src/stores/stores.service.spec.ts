/**
 * WS-A core spec: masked credentials, per-kind licence micro,
 * graceful unconfigured state, domain identity. Prisma/encryption/
 * registry/features are hand mocks — no DB, no Redis.
 */
import { ForbiddenException } from '@nestjs/common';
import { StoresService } from './stores.service';
import { normaliseStoreDomain } from './store.constants';
import { storesEnabled, scopeEnabled } from './store-flags';

const storeRow = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'WOOCOMMERCE',
  name: 'Woo Shop',
  domainNormalised: 'shop.example.com',
  providerStoreId: null,
  status: 'PENDING',
  healthState: 'DISCONNECTED',
  autoSyncEnabled: true,
  logoUrl: null,
  settings: {},
  pluginVersion: null,
  capabilities: null,
  lastSyncAt: null,
  lastHealthCheckAt: null,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeService(opts: { licensed?: string[]; adapter?: boolean } = {}) {
  const licensed = new Set(opts.licensed ?? ['admin_woocommerce_stores']);
  const prisma: any = {
    externalStore: {
      findMany: jest.fn().mockResolvedValue([storeRow]),
      findUnique: jest.fn().mockResolvedValue(storeRow),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }: any) => ({ ...storeRow, ...data })),
      update: jest.fn().mockImplementation(({ data }: any) => ({ ...storeRow, ...data })),
    },
    externalStoreCredential: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'cred-1',
        rotatedAt: new Date(),
        credentialsEnc: 'enc',
      }),
      create: jest.fn().mockResolvedValue({ id: 'cred-2' }),
    },
    externalStoreHealthCheck: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  const encryption: any = {
    isConfigured: () => true,
    encrypt: (s: string) => `enc:${s}`,
    decrypt: () => JSON.stringify({ consumerKey: 'ck_secret', consumerSecret: 'cs_secret' }),
  };
  const registry: any = {
    has: () => !!opts.adapter,
    get: () => undefined,
    registeredKinds: () => [],
  };
  const features: any = { canUse: (k: string) => licensed.has(k) };
  return {
    service: new StoresService(prisma, encryption, registry, features),
    prisma,
  };
}

describe('StoresService (Phase 7 WS-A)', () => {
  it('masked view exposes credential key names, never values', async () => {
    const { service } = makeService();
    const view = await service.get(storeRow.id);
    expect(view.credentialKeys).toEqual(['consumerKey', 'consumerSecret']);
    expect(JSON.stringify(view)).not.toContain('ck_secret');
    expect(JSON.stringify(view)).not.toContain('cs_secret');
    expect(view.hasCredentials).toBe(true);
  });

  it('unconfigured (no adapter) is graceful: configured=false, test answers reason', async () => {
    const { service } = makeService({ adapter: false });
    const view = await service.get(storeRow.id);
    expect(view.configured).toBe(false);
    expect(view.adapterRegistered).toBe(false);
    const result = await service.testConnection(storeRow.id, {});
    expect(result.ok).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.reason).toBe('adapter_not_configured');
  });

  it('per-kind micro: unlicensed kind refused on create and hidden from list', async () => {
    const { service } = makeService({ licensed: [] });
    await expect(
      service.create({ kind: 'SHOPIFY', name: 'S' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const list = await service.list();
    expect(list.licensedKinds).toEqual([]);
    expect(list.stores).toEqual([]);
  });

  it('domain normalisation is the identity rule', () => {
    expect(normaliseStoreDomain('https://www.Shop.Example.com/path?x=1')).toBe(
      'shop.example.com',
    );
    expect(normaliseStoreDomain('myshop.myshopify.com')).toBe('myshop.myshopify.com');
    expect(normaliseStoreDomain('')).toBeNull();
  });

  it('kill-switch flags default ON, explicit false disables (MT BR-25)', () => {
    expect(storesEnabled({})).toBe(true);
    expect(storesEnabled({ THIRD_PARTY_STORES_ENABLED: 'false' })).toBe(false);
    expect(scopeEnabled('PRODUCT', { store_product_sync_enabled: 'false' })).toBe(false);
    expect(scopeEnabled('ORDER_INGEST', {})).toBe(true);
  });
});
