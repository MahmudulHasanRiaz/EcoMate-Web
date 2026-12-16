/**
 * BYO marketing-OAuth app config (Meta / Google Ads / TikTok) —
 * EcoMate-Web single-tenant adaptation of the multi-tenant
 * MarketingOAuthAppsClient (Phase 4 WS-B, Boss Q-C3).
 *
 * There is NO central relay and NO EcoMate-owned app: the client
 * registers their OWN Meta/Google/TikTok app and pastes its
 * credentials in Marketing → Connections → "Your ad apps". The whole
 * config is stored as ONE AES-256-GCM encrypted SystemSetting row
 * (`marketing_oauth_apps`, EncryptionService — the same service that
 * already protects connection tokens), so a database dump never
 * reveals an app secret / developer token. Secrets are never logged
 * and never returned over HTTP: the settings view exposes only
 * `has*` booleans for secret fields.
 *
 * Each platform is independently enable/disable-able and
 * config-gated (Boss 2026-12-09, kept from MT): an unconfigured or
 * disabled platform fails closed ("not configured") and its connect
 * button is hidden by the UI via the availability endpoint; it never
 * produces a fabricated connect URL and never falls back to env vars
 * or another platform's credentials.
 *
 * Legacy migration: pre-Phase-4 installs may hold plaintext
 * `marketing_app_id` / `marketing_app_secret` (manual-token Meta
 * exchange) and `marketing_webhook_*` settings. Those are honoured
 * as the facebook config until the first BYO save, which migrates
 * them into the encrypted row and deletes the plaintext keys.
 */
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { EncryptionService } from '../../common/utils/encryption';
import type { MarketingOAuthProvider } from './marketing-oauth-state';

export interface MetaMarketingAppConfig {
  enabled: boolean;
  appId: string | null;
  appSecret: string | null;
  /** Facebook Login for Business configuration id (optional but recommended). */
  configId: string | null;
  graphVersion: string | null;
  /** Client-chosen token pasted into their Meta app's webhook config. */
  webhookVerifyToken: string | null;
}
export interface GoogleMarketingAppConfig {
  enabled: boolean;
  clientId: string | null;
  clientSecret: string | null;
  /** Google Ads developer token (manager-account API Center, approval-gated). */
  developerToken: string | null;
  /** Optional manager (MCC) customer id used as login-customer-id. */
  loginCustomerId: string | null;
  apiVersion: string | null;
}
export interface TikTokMarketingAppConfig {
  enabled: boolean;
  appId: string | null;
  secret: string | null;
  /** Advertiser authorization URL copied from TikTok My Apps (optional). */
  authUrl: string | null;
}
export interface MarketingOAuthApps {
  stored: boolean;
  facebook: MetaMarketingAppConfig;
  google_ads: GoogleMarketingAppConfig;
  tiktok: TikTokMarketingAppConfig;
}

export const DEFAULT_META_GRAPH_VERSION = 'v23.0';
export const DEFAULT_GOOGLE_ADS_API_VERSION = 'v21';
export const MARKETING_OAUTH_APPS_SETTING = 'marketing_oauth_apps';

/** Legacy plaintext keys migrated into the encrypted row on first save. */
const LEGACY_KEYS = {
  appId: 'marketing_app_id',
  appSecret: 'marketing_app_secret',
  webhookVerifyToken: 'marketing_webhook_verify_token',
  webhookAppSecret: 'marketing_webhook_app_secret',
} as const;

const EMPTY: MarketingOAuthApps = {
  stored: false,
  facebook: {
    enabled: false,
    appId: null,
    appSecret: null,
    configId: null,
    graphVersion: null,
    webhookVerifyToken: null,
  },
  google_ads: {
    enabled: false,
    clientId: null,
    clientSecret: null,
    developerToken: null,
    loginCustomerId: null,
    apiVersion: null,
  },
  tiktok: { enabled: false, appId: null, secret: null, authUrl: null },
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export function parseMarketingOAuthApps(body: unknown): MarketingOAuthApps {
  const row = rec(body);
  const meta = rec(row['facebook'] ?? row['meta']);
  const google = rec(row['google_ads'] ?? row['google']);
  const tiktok = rec(row['tiktok']);
  return {
    stored: row['stored'] === true,
    facebook: {
      enabled: meta['enabled'] === true,
      appId: str(meta['appId']),
      appSecret: str(meta['appSecret']),
      configId: str(meta['configId']),
      graphVersion: str(meta['graphVersion']),
      webhookVerifyToken: str(meta['webhookVerifyToken']),
    },
    google_ads: {
      enabled: google['enabled'] === true,
      clientId: str(google['clientId']),
      clientSecret: str(google['clientSecret']),
      developerToken: str(google['developerToken']),
      loginCustomerId: str(google['loginCustomerId'])?.replace(/-/g, '') ?? null,
      apiVersion: str(google['apiVersion']),
    },
    tiktok: {
      enabled: tiktok['enabled'] === true,
      appId: str(tiktok['appId']),
      // Platform/internal shape names it `appSecret` (like Meta); the
      // BYO stored/admin shape names it `secret`. Accept both — the
      // MT original did (`secret ?? appSecret`); dropping the alias
      // in the port made a fully-configured TikTok report
      // configured=false (CI #950). Canonical `secret` wins.
      secret: str(tiktok['secret']) ?? str(tiktok['appSecret']),
      authUrl: str(tiktok['authUrl']),
    },
  };
}

/** Per-provider readiness — independent by design (Boss 2026-12-09). */
export function marketingProviderConfigured(
  apps: MarketingOAuthApps,
  provider: MarketingOAuthProvider,
): boolean {
  switch (provider) {
    case 'facebook':
      return Boolean(
        apps.facebook.enabled && apps.facebook.appId && apps.facebook.appSecret,
      );
    case 'google_ads':
      return Boolean(
        apps.google_ads.enabled &&
          apps.google_ads.clientId &&
          apps.google_ads.clientSecret &&
          apps.google_ads.developerToken,
      );
    case 'tiktok': {
      if (!apps.tiktok.enabled || !apps.tiktok.appId || !apps.tiktok.secret) {
        return false;
      }
      if (!apps.tiktok.authUrl) return true;
      try {
        return new URL(apps.tiktok.authUrl).protocol === 'https:';
      } catch {
        return false;
      }
    }
  }
}

export function metaGraphVersion(apps: MarketingOAuthApps): string {
  const v = apps.facebook.graphVersion ?? DEFAULT_META_GRAPH_VERSION;
  return /^v\d+\.\d+$/.test(v) ? v : DEFAULT_META_GRAPH_VERSION;
}
export function googleAdsApiVersion(apps: MarketingOAuthApps): string {
  const v = apps.google_ads.apiVersion ?? DEFAULT_GOOGLE_ADS_API_VERSION;
  return /^v\d+$/.test(v) ? v : DEFAULT_GOOGLE_ADS_API_VERSION;
}

const PROVIDER_LABEL: Record<MarketingOAuthProvider, string> = {
  facebook: 'Meta Ads',
  google_ads: 'Google Ads',
  tiktok: 'TikTok Ads',
};

/**
 * Public API base for OAuth redirect + webhook URLs the client
 * registers in their own provider app. PUBLIC_API_BASE_URL wins;
 * otherwise the deployment's admin surface (admin.<CLIENT_DOMAIN>,
 * Phase 3 trusted-origins derivation) serves /api on the same host.
 */
export function marketingPublicApiBase(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const explicit = (env.PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https:\/\//i.test(explicit)) return explicit;
  const domain = (env.CLIENT_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (domain && !domain.includes(' ')) return `https://admin.${domain}`;
  return null;
}

export interface MarketingOAuthAppsSettingsView {
  stored: boolean;
  facebook: {
    enabled: boolean;
    appId: string | null;
    hasAppSecret: boolean;
    configId: string | null;
    graphVersion: string | null;
    webhookVerifyToken: string | null;
    configured: boolean;
  };
  google_ads: {
    enabled: boolean;
    clientId: string | null;
    hasClientSecret: boolean;
    hasDeveloperToken: boolean;
    loginCustomerId: string | null;
    apiVersion: string | null;
    configured: boolean;
  };
  tiktok: {
    enabled: boolean;
    appId: string | null;
    hasSecret: boolean;
    authUrl: string | null;
    configured: boolean;
  };
  /** Exact URIs to register in the client's own provider apps. */
  redirectUris: Record<MarketingOAuthProvider, string | null>;
  webhookUrl: string | null;
}

@Injectable()
export class MarketingOAuthAppsService {
  private readonly logger = new Logger(MarketingOAuthAppsService.name);
  private static readonly TTL_MS = 60_000;
  private cached: { value: MarketingOAuthApps; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  async getApps(): Promise<MarketingOAuthApps> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < MarketingOAuthAppsService.TTL_MS) {
      return this.cached.value;
    }
    const value = await this.load();
    this.cached = { value, at: now };
    return value;
  }

  private async load(): Promise<MarketingOAuthApps> {
    try {
      const row = await this.prisma.systemSetting.findUnique({
        where: { key: MARKETING_OAUTH_APPS_SETTING },
      });
      if (row?.value) {
        const parsed = parseMarketingOAuthApps(
          JSON.parse(this.encryption.decrypt(row.value)),
        );
        return { ...parsed, stored: true };
      }
    } catch (error) {
      // Undecryptable/corrupt row fails closed (all providers
      // unconfigured) — never log the row or any secret material.
      this.logger.warn(
        `Marketing OAuth BYO config unreadable, providers report unconfigured: ${error instanceof Error ? error.message : String(error)}`,
      );
      return EMPTY;
    }
    // Legacy plaintext Meta settings (pre-BYO installs) keep working
    // until the first BYO save migrates them into the encrypted row.
    try {
      const rows = await this.prisma.systemSetting.findMany({
        where: { key: { in: Object.values(LEGACY_KEYS) } },
      });
      const byKey = new Map(rows.map((r) => [r.key, r.value]));
      const appId = str(byKey.get(LEGACY_KEYS.appId));
      const appSecret =
        str(byKey.get(LEGACY_KEYS.appSecret)) ??
        str(byKey.get(LEGACY_KEYS.webhookAppSecret));
      if (appId || appSecret) {
        return {
          ...EMPTY,
          facebook: {
            ...EMPTY.facebook,
            enabled: Boolean(appId && appSecret),
            appId,
            appSecret,
            webhookVerifyToken: str(byKey.get(LEGACY_KEYS.webhookVerifyToken)),
          },
        };
      }
    } catch {
      // Legacy lookup failure must not break availability reads.
    }
    return EMPTY;
  }

  /**
   * Boss 2026-12-09 (kept from MT): disabling a provider pauses sync
   * for its already-connected accounts (data/history stay). Paused
   * ONLY on an explicit stored config with enabled=false — a config
   * that was never stored (manual-token installs) must not silently
   * stop existing sync.
   */
  async providerSyncPaused(
    provider: MarketingOAuthProvider,
  ): Promise<boolean> {
    const apps = await this.getApps();
    if (!apps.stored) return false;
    return apps[provider].enabled !== true;
  }

  /** Fail-closed per provider: disabled/unconfigured → 400, never a dead redirect. */
  async requireProvider(
    provider: MarketingOAuthProvider,
  ): Promise<MarketingOAuthApps> {
    const apps = await this.getApps();
    if (!marketingProviderConfigured(apps, provider)) {
      throw new BadRequestException(
        `${PROVIDER_LABEL[provider]} one-click connect is not configured. Add your own ${PROVIDER_LABEL[provider]} app credentials in Marketing → Connections → Your ad apps, or use manual token connect instead.`,
      );
    }
    return apps;
  }

  /** Availability for UI show/hide — booleans only, never ids/secrets. */
  async availability(): Promise<
    { provider: MarketingOAuthProvider; configured: boolean }[]
  > {
    const apps = await this.getApps();
    return (['facebook', 'google_ads', 'tiktok'] as const).map((provider) => ({
      provider,
      configured: marketingProviderConfigured(apps, provider),
    }));
  }

  /** Redacted settings for the BYO settings card (manage_marketing only). */
  async settingsView(): Promise<MarketingOAuthAppsSettingsView> {
    const apps = await this.getApps();
    const base = marketingPublicApiBase();
    const seg: Record<MarketingOAuthProvider, string> = {
      facebook: 'meta',
      google_ads: 'google',
      tiktok: 'tiktok',
    };
    return {
      stored: apps.stored,
      facebook: {
        enabled: apps.facebook.enabled,
        appId: apps.facebook.appId,
        hasAppSecret: Boolean(apps.facebook.appSecret),
        configId: apps.facebook.configId,
        graphVersion: apps.facebook.graphVersion,
        webhookVerifyToken: apps.facebook.webhookVerifyToken,
        configured: marketingProviderConfigured(apps, 'facebook'),
      },
      google_ads: {
        enabled: apps.google_ads.enabled,
        clientId: apps.google_ads.clientId,
        hasClientSecret: Boolean(apps.google_ads.clientSecret),
        hasDeveloperToken: Boolean(apps.google_ads.developerToken),
        loginCustomerId: apps.google_ads.loginCustomerId,
        apiVersion: apps.google_ads.apiVersion,
        configured: marketingProviderConfigured(apps, 'google_ads'),
      },
      tiktok: {
        enabled: apps.tiktok.enabled,
        appId: apps.tiktok.appId,
        hasSecret: Boolean(apps.tiktok.secret),
        authUrl: apps.tiktok.authUrl,
        configured: marketingProviderConfigured(apps, 'tiktok'),
      },
      redirectUris: {
        facebook: base ? `${base}/api/marketing-attribution/oauth/${seg.facebook}/callback` : null,
        google_ads: base ? `${base}/api/marketing-attribution/oauth/${seg.google_ads}/callback` : null,
        tiktok: base ? `${base}/api/marketing-attribution/oauth/${seg.tiktok}/callback` : null,
      },
      webhookUrl: base ? `${base}/api/marketing/webhooks/meta` : null,
    };
  }

  /**
   * Merge-save from the settings card. Secret fields: undefined or
   * '' keeps the stored secret (the UI never receives it back);
   * explicit null clears it. Non-secret fields: undefined keeps,
   * null/'' clears. The merged config is encrypted as one row and
   * legacy plaintext keys are deleted in the same transaction.
   */
  async updateSettings(
    input: Record<string, unknown>,
  ): Promise<MarketingOAuthAppsSettingsView> {
    const current = await this.getApps();
    const mergeSecret = (next: unknown, prev: string | null): string | null =>
      next === undefined || next === '' ? prev : str(next);
    const mergePlain = (next: unknown, prev: string | null): string | null =>
      next === undefined ? prev : str(next);
    const mergeEnabled = (next: unknown, prev: boolean): boolean =>
      next === undefined ? prev : next === true;

    const fb = rec(input['facebook'] ?? input['meta']);
    const gg = rec(input['google_ads'] ?? input['google']);
    const tt = rec(input['tiktok']);

    const next: MarketingOAuthApps = {
      stored: true,
      facebook: {
        enabled: mergeEnabled(fb['enabled'], current.facebook.enabled),
        appId: mergePlain(fb['appId'], current.facebook.appId),
        appSecret: mergeSecret(fb['appSecret'], current.facebook.appSecret),
        configId: mergePlain(fb['configId'], current.facebook.configId),
        graphVersion: mergePlain(fb['graphVersion'], current.facebook.graphVersion),
        webhookVerifyToken:
          mergePlain(fb['webhookVerifyToken'], current.facebook.webhookVerifyToken) ??
          randomBytes(24).toString('hex'),
      },
      google_ads: {
        enabled: mergeEnabled(gg['enabled'], current.google_ads.enabled),
        clientId: mergePlain(gg['clientId'], current.google_ads.clientId),
        clientSecret: mergeSecret(gg['clientSecret'], current.google_ads.clientSecret),
        developerToken: mergeSecret(gg['developerToken'], current.google_ads.developerToken),
        loginCustomerId:
          mergePlain(gg['loginCustomerId'], current.google_ads.loginCustomerId)?.replace(/-/g, '') ?? null,
        apiVersion: mergePlain(gg['apiVersion'], current.google_ads.apiVersion),
      },
      tiktok: {
        enabled: mergeEnabled(tt['enabled'], current.tiktok.enabled),
        appId: mergePlain(tt['appId'], current.tiktok.appId),
        // `appSecret` alias (platform shape) accepted on save too;
        // explicit `secret: null` still clears (key presence wins).
        secret: mergeSecret(
          'secret' in tt ? tt['secret'] : tt['appSecret'],
          current.tiktok.secret,
        ),
        authUrl: mergePlain(tt['authUrl'], current.tiktok.authUrl),
      },
    };

    if (next.tiktok.authUrl) {
      let ok = false;
      try {
        ok = new URL(next.tiktok.authUrl).protocol === 'https:';
      } catch {
        ok = false;
      }
      if (!ok) throw new BadRequestException('TikTok authorization URL must be an https:// URL');
    }
    if (next.facebook.graphVersion && !/^v\d+\.\d+$/.test(next.facebook.graphVersion)) {
      throw new BadRequestException('Meta Graph version must look like v23.0');
    }
    if (next.google_ads.apiVersion && !/^v\d+$/.test(next.google_ads.apiVersion)) {
      throw new BadRequestException('Google Ads API version must look like v21');
    }

    const encrypted = this.encryption.encrypt(JSON.stringify(next));
    await this.prisma.$transaction([
      this.prisma.systemSetting.upsert({
        where: { key: MARKETING_OAUTH_APPS_SETTING },
        create: { key: MARKETING_OAUTH_APPS_SETTING, value: encrypted },
        update: { value: encrypted },
      }),
      // Plaintext legacy secrets must not survive the encrypted save.
      this.prisma.systemSetting.deleteMany({
        where: { key: { in: Object.values(LEGACY_KEYS) } },
      }),
    ]);
    this.cached = { value: next, at: Date.now() };
    return this.settingsView();
  }
}
