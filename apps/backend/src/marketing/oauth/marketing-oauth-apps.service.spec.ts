import {
  MarketingOAuthAppsService,
  marketingProviderConfigured,
  marketingPublicApiBase,
} from './marketing-oauth-apps.service';
import { EncryptionService } from '../../common/utils/encryption';

/**
 * BYO app-credentials storage (Boss Q-C3): encrypted at rest,
 * secrets never returned, legacy plaintext migrated + deleted on
 * first save, per-provider config gating fails closed.
 * Uses the REAL EncryptionService (AES-256-GCM) with a test key.
 */
describe('MarketingOAuthAppsService (BYO)', () => {
  const OLD_ENV = process.env;
  let rows: Map<string, string>;
  let service: MarketingOAuthAppsService;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      LICENSE_ENCRYPTION_KEY: 'a'.repeat(64),
      PUBLIC_API_BASE_URL: 'https://admin.shop.example.com',
    };
    rows = new Map();
    const prisma: any = {
      systemSetting: {
        findUnique: jest.fn(async ({ where }: any) =>
          rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          where.key.in
            .filter((k: string) => rows.has(k))
            .map((k: string) => ({ key: k, value: rows.get(k) })),
        ),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          rows.set(where.key, rows.has(where.key) ? update.value : create.value);
          return { key: where.key };
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          let count = 0;
          for (const k of where.key.in) if (rows.delete(k)) count++;
          return { count };
        }),
      },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    service = new MarketingOAuthAppsService(prisma, new EncryptionService());
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('unconfigured by default: every provider fails closed', async () => {
    expect(await service.availability()).toEqual([
      { provider: 'facebook', configured: false },
      { provider: 'google_ads', configured: false },
      { provider: 'tiktok', configured: false },
    ]);
    await expect(service.requireProvider('facebook')).rejects.toThrow(
      /Your ad apps/,
    );
    expect(await service.providerSyncPaused('facebook')).toBe(false);
  });

  it('saves encrypted, returns redacted view, blank secret keeps stored', async () => {
    const view = await service.updateSettings({
      facebook: { enabled: true, appId: 'meta-app', appSecret: 'meta-secret' },
      google_ads: {
        enabled: true,
        clientId: 'g-client',
        clientSecret: 'g-secret',
        developerToken: 'dev-token',
        loginCustomerId: '123-456-7890',
      },
      tiktok: { enabled: true, appId: 'tt-app', secret: 'tt-secret' },
    });
    expect(view.facebook.configured).toBe(true);
    expect(view.google_ads.configured).toBe(true);
    expect(view.tiktok.configured).toBe(true);
    expect(view.google_ads.loginCustomerId).toBe('1234567890');
    expect(view.redirectUris.facebook).toBe(
      'https://admin.shop.example.com/api/marketing-attribution/oauth/meta/callback',
    );
    expect(view.redirectUris.google_ads).toContain('/oauth/google/callback');
    expect(view.webhookUrl).toBe(
      'https://admin.shop.example.com/api/marketing/webhooks/meta',
    );
    expect(view.facebook.webhookVerifyToken).toBeTruthy();

    const stored = rows.get('marketing_oauth_apps')!;
    expect(stored).toMatch(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
    for (const secret of ['meta-secret', 'g-secret', 'dev-token', 'tt-secret']) {
      expect(stored).not.toContain(secret);
      expect(JSON.stringify(view)).not.toContain(secret);
    }

    // Blank secret on re-save keeps the stored secret (UI never sees it).
    const view2 = await service.updateSettings({
      facebook: { enabled: true, appId: 'meta-app', appSecret: '' },
    });
    expect(view2.facebook.hasAppSecret).toBe(true);
    expect(view2.facebook.configured).toBe(true);
    const apps = await service.getApps();
    expect(apps.facebook.appSecret).toBe('meta-secret');
    expect(apps.google_ads.developerToken).toBe('dev-token');

    // Explicit null clears.
    const view3 = await service.updateSettings({
      tiktok: { enabled: true, appId: 'tt-app', secret: null },
    });
    expect(view3.tiktok.hasSecret).toBe(false);
    expect(view3.tiktok.configured).toBe(false);
  });

  it('disabled stored provider pauses sync; never-stored does not', async () => {
    await service.updateSettings({
      facebook: { enabled: false, appId: 'a', appSecret: 's' },
    });
    expect(await service.providerSyncPaused('facebook')).toBe(true);
    expect(marketingProviderConfigured(await service.getApps(), 'facebook')).toBe(false);
  });

  it('legacy plaintext Meta settings honoured, then migrated + deleted', async () => {
    rows.set('marketing_app_id', 'legacy-app');
    rows.set('marketing_app_secret', 'legacy-secret');
    rows.set('marketing_webhook_verify_token', 'legacy-verify');
    const before = await service.getApps();
    expect(before.stored).toBe(false);
    expect(before.facebook.appId).toBe('legacy-app');
    expect(marketingProviderConfigured(before, 'facebook')).toBe(true);
    expect(await service.providerSyncPaused('facebook')).toBe(false);

    const view = await service.updateSettings({
      google_ads: { enabled: false },
    });
    expect(view.facebook.appId).toBe('legacy-app');
    expect(view.facebook.hasAppSecret).toBe(true);
    expect(view.facebook.webhookVerifyToken).toBe('legacy-verify');
    expect(rows.has('marketing_app_secret')).toBe(false);
    expect(rows.has('marketing_app_id')).toBe(false);
    expect(rows.has('marketing_webhook_verify_token')).toBe(false);
    expect(rows.get('marketing_oauth_apps')).not.toContain('legacy-secret');
  });

  it('rejects non-https TikTok auth URL and bad version strings', async () => {
    await expect(
      service.updateSettings({ tiktok: { authUrl: 'http://evil.example.com' } }),
    ).rejects.toThrow(/https/);
    await expect(
      service.updateSettings({ facebook: { graphVersion: 'latest' } }),
    ).rejects.toThrow(/v23\.0/);
    await expect(
      service.updateSettings({ google_ads: { apiVersion: '21' } }),
    ).rejects.toThrow(/v21/);
  });

  it('public API base: explicit wins, CLIENT_DOMAIN derives admin host', () => {
    expect(marketingPublicApiBase({ PUBLIC_API_BASE_URL: 'https://api.x.com/' })).toBe(
      'https://api.x.com',
    );
    expect(marketingPublicApiBase({ CLIENT_DOMAIN: 'shop.example.com' })).toBe(
      'https://admin.shop.example.com',
    );
    expect(marketingPublicApiBase({})).toBeNull();
  });
});
