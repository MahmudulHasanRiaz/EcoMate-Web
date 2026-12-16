/**
 * BYO inbox channel config (Phase 6 WS-B) — Phase 4 marketing BYO
 * pattern reused: the client's OWN Meta app / Pages / IG account /
 * WhatsApp WABA + phone number, stored as ONE AES-256-GCM encrypted
 * SystemSetting row (`inbox_channel_apps`, EncryptionService). No
 * central relay, no EcoMate-owned app, no env fallback. Secrets are
 * never logged and never returned: the settings view exposes only
 * `has*` booleans (verify token is returned to the settings admin
 * because they must paste it into their own Meta app, same as the
 * Phase 4 marketing view). Unconfigured/disabled channels fail
 * closed and report configured=false so the UI hides them.
 *
 * TikTok is a config placeholder only in this slice: fields are
 * stored so WS-C can render the card, but configured is always false
 * until a TikTok adapter lands (MT has one; ST BYO auth is not in
 * the WS-B contract). Honest state, never a fake connect.
 */
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { EncryptionService } from '../../common/utils/encryption';
import type { InboxChannel } from './channel-contract';

export const INBOX_CHANNEL_APPS_SETTING = 'inbox_channel_apps';
export const DEFAULT_INBOX_GRAPH_VERSION = 'v24.0';

export interface MessengerPageConfig {
  pageId: string;
  name: string | null;
  pageAccessToken: string | null;
}

export interface InboxChannelApps {
  stored: boolean;
  meta: {
    appId: string | null;
    appSecret: string | null;
    verifyToken: string | null;
    graphVersion: string | null;
  };
  website: { enabled: boolean };
  messenger: { enabled: boolean; pages: MessengerPageConfig[] };
  instagram: {
    enabled: boolean;
    igAccountId: string | null;
    accessToken: string | null;
  };
  whatsapp: {
    enabled: boolean;
    wabaId: string | null;
    phoneNumberId: string | null;
    accessToken: string | null;
    defaultTemplateName: string | null;
    defaultTemplateLanguage: string | null;
  };
  tiktok: {
    enabled: boolean;
    appId: string | null;
    clientSecret: string | null;
    accessToken: string | null;
    businessId: string | null;
  };
}

const EMPTY: InboxChannelApps = {
  stored: false,
  meta: { appId: null, appSecret: null, verifyToken: null, graphVersion: null },
  website: { enabled: false },
  messenger: { enabled: false, pages: [] },
  instagram: { enabled: false, igAccountId: null, accessToken: null },
  whatsapp: {
    enabled: false,
    wabaId: null,
    phoneNumberId: null,
    accessToken: null,
    defaultTemplateName: null,
    defaultTemplateLanguage: null,
  },
  tiktok: {
    enabled: false,
    appId: null,
    clientSecret: null,
    accessToken: null,
    businessId: null,
  },
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export function parseInboxChannelApps(body: unknown): InboxChannelApps {
  const row = rec(body);
  const meta = rec(row['meta']);
  const messenger = rec(row['messenger']);
  const instagram = rec(row['instagram']);
  const whatsapp = rec(row['whatsapp']);
  const tiktok = rec(row['tiktok']);
  const pagesRaw = Array.isArray(messenger['pages']) ? messenger['pages'] : [];
  return {
    stored: row['stored'] === true,
    meta: {
      appId: str(meta['appId']),
      appSecret: str(meta['appSecret']),
      verifyToken: str(meta['verifyToken']),
      graphVersion: str(meta['graphVersion']),
    },
    website: { enabled: rec(row['website'])['enabled'] === true },
    messenger: {
      enabled: messenger['enabled'] === true,
      pages: pagesRaw
        .map((p) => {
          const page = rec(p);
          return {
            pageId: str(page['pageId']) ?? '',
            name: str(page['name']),
            pageAccessToken: str(page['pageAccessToken']),
          };
        })
        .filter((p) => p.pageId),
    },
    instagram: {
      enabled: instagram['enabled'] === true,
      igAccountId: str(instagram['igAccountId']),
      accessToken: str(instagram['accessToken']),
    },
    whatsapp: {
      enabled: whatsapp['enabled'] === true,
      wabaId: str(whatsapp['wabaId']),
      phoneNumberId: str(whatsapp['phoneNumberId']),
      accessToken: str(whatsapp['accessToken']),
      defaultTemplateName: str(whatsapp['defaultTemplateName']),
      defaultTemplateLanguage: str(whatsapp['defaultTemplateLanguage']),
    },
    tiktok: {
      enabled: tiktok['enabled'] === true,
      appId: str(tiktok['appId']),
      clientSecret: str(tiktok['clientSecret']),
      accessToken: str(tiktok['accessToken']),
      businessId: str(tiktok['businessId']),
    },
  };
}

export interface ChannelReadiness {
  configured: boolean;
  missing: string[];
}

export function channelReadiness(
  apps: InboxChannelApps,
  channel: InboxChannel,
): ChannelReadiness {
  const missing: string[] = [];
  const needMeta = () => {
    if (!apps.meta.appSecret) missing.push('meta.appSecret');
    if (!apps.meta.verifyToken) missing.push('meta.verifyToken');
  };
  switch (channel) {
    case 'WEBSITE':
      if (!apps.website.enabled) missing.push('website.enabled');
      break;
    case 'MESSENGER':
      if (!apps.messenger.enabled) missing.push('messenger.enabled');
      needMeta();
      if (!apps.messenger.pages.some((p) => p.pageAccessToken))
        missing.push('messenger.pages[].pageAccessToken');
      break;
    case 'INSTAGRAM':
      if (!apps.instagram.enabled) missing.push('instagram.enabled');
      needMeta();
      if (!apps.instagram.igAccountId) missing.push('instagram.igAccountId');
      if (!apps.instagram.accessToken) missing.push('instagram.accessToken');
      break;
    case 'WHATSAPP':
      if (!apps.whatsapp.enabled) missing.push('whatsapp.enabled');
      needMeta();
      if (!apps.whatsapp.wabaId) missing.push('whatsapp.wabaId');
      if (!apps.whatsapp.phoneNumberId) missing.push('whatsapp.phoneNumberId');
      if (!apps.whatsapp.accessToken) missing.push('whatsapp.accessToken');
      break;
    case 'TIKTOK':
      // Placeholder only in WS-B — never report configured.
      missing.push('tiktok.adapter_not_implemented');
      break;
  }
  return { configured: missing.length === 0, missing };
}

export function inboxGraphVersion(apps: InboxChannelApps): string {
  const v = apps.meta.graphVersion ?? DEFAULT_INBOX_GRAPH_VERSION;
  return /^v\d+\.\d+$/.test(v) ? v : DEFAULT_INBOX_GRAPH_VERSION;
}

/** Public base for webhook URLs the client registers in their Meta app. */
export function inboxPublicApiBase(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const explicit = (env.PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https:\/\//i.test(explicit)) return explicit;
  const domain = (env.CLIENT_DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (domain && !domain.includes(' ')) return `https://admin.${domain}`;
  return null;
}

@Injectable()
export class InboxChannelSettingsService {
  private readonly logger = new Logger(InboxChannelSettingsService.name);
  private static readonly TTL_MS = 60_000;
  private cached: { value: InboxChannelApps; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  async getApps(): Promise<InboxChannelApps> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < InboxChannelSettingsService.TTL_MS) {
      return this.cached.value;
    }
    const value = await this.load();
    this.cached = { value, at: now };
    return value;
  }

  private async load(): Promise<InboxChannelApps> {
    try {
      const row = await this.prisma.systemSetting.findUnique({
        where: { key: INBOX_CHANNEL_APPS_SETTING },
      });
      if (row?.value) {
        const parsed = parseInboxChannelApps(
          JSON.parse(this.encryption.decrypt(row.value)),
        );
        return { ...parsed, stored: true };
      }
    } catch (error) {
      // Undecryptable/corrupt row fails closed (all channels
      // unconfigured) — never log the row or any secret material.
      this.logger.warn(
        `Inbox BYO config unreadable, channels report unconfigured: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return EMPTY;
  }

  /** Redacted settings view for WS-C. Secrets → has* booleans only. */
  async settingsView() {
    const apps = await this.getApps();
    const base = inboxPublicApiBase();
    const readiness = (c: InboxChannel) => channelReadiness(apps, c);
    return {
      stored: apps.stored,
      meta: {
        appId: apps.meta.appId,
        hasAppSecret: Boolean(apps.meta.appSecret),
        verifyToken: apps.meta.verifyToken,
        graphVersion: apps.meta.graphVersion,
      },
      website: { enabled: apps.website.enabled, ...readiness('WEBSITE') },
      messenger: {
        enabled: apps.messenger.enabled,
        pages: apps.messenger.pages.map((p) => ({
          pageId: p.pageId,
          name: p.name,
          hasPageAccessToken: Boolean(p.pageAccessToken),
        })),
        ...readiness('MESSENGER'),
      },
      instagram: {
        enabled: apps.instagram.enabled,
        igAccountId: apps.instagram.igAccountId,
        hasAccessToken: Boolean(apps.instagram.accessToken),
        ...readiness('INSTAGRAM'),
      },
      whatsapp: {
        enabled: apps.whatsapp.enabled,
        wabaId: apps.whatsapp.wabaId,
        phoneNumberId: apps.whatsapp.phoneNumberId,
        hasAccessToken: Boolean(apps.whatsapp.accessToken),
        defaultTemplateName: apps.whatsapp.defaultTemplateName,
        defaultTemplateLanguage: apps.whatsapp.defaultTemplateLanguage,
        ...readiness('WHATSAPP'),
      },
      tiktok: {
        enabled: apps.tiktok.enabled,
        appId: apps.tiktok.appId,
        businessId: apps.tiktok.businessId,
        hasClientSecret: Boolean(apps.tiktok.clientSecret),
        hasAccessToken: Boolean(apps.tiktok.accessToken),
        ...readiness('TIKTOK'),
      },
      webhookUrls: {
        meta: base ? `${base}/api/inbox/webhooks/meta` : null,
        whatsapp: base ? `${base}/api/inbox/webhooks/whatsapp` : null,
      },
    };
  }

  /**
   * Merge-save. Secret fields: undefined/'' keeps the stored secret
   * (UI never receives it back); explicit null clears. Page tokens
   * merge by pageId when a pages array is sent. One encrypted row.
   */
  async updateSettings(input: Record<string, unknown>) {
    const current = await this.getApps();
    const mergeSecret = (next: unknown, prev: string | null): string | null =>
      next === undefined || next === '' ? prev : str(next);
    const mergePlain = (next: unknown, prev: string | null): string | null =>
      next === undefined ? prev : str(next);
    const mergeEnabled = (next: unknown, prev: boolean): boolean =>
      next === undefined ? prev : next === true;

    const meta = rec(input['meta']);
    const messenger = rec(input['messenger']);
    const instagram = rec(input['instagram']);
    const whatsapp = rec(input['whatsapp']);
    const tiktok = rec(input['tiktok']);

    let pages = current.messenger.pages;
    if (Array.isArray(messenger['pages'])) {
      const prevById = new Map(current.messenger.pages.map((p) => [p.pageId, p]));
      pages = messenger['pages']
        .map((raw) => {
          const page = rec(raw);
          const pageId = str(page['pageId']) ?? '';
          const prev = prevById.get(pageId);
          return {
            pageId,
            name: mergePlain(page['name'], prev?.name ?? null),
            pageAccessToken: mergeSecret(
              page['pageAccessToken'],
              prev?.pageAccessToken ?? null,
            ),
          };
        })
        .filter((p) => p.pageId);
    }

    const next: InboxChannelApps = {
      stored: true,
      meta: {
        appId: mergePlain(meta['appId'], current.meta.appId),
        appSecret: mergeSecret(meta['appSecret'], current.meta.appSecret),
        verifyToken:
          mergePlain(meta['verifyToken'], current.meta.verifyToken) ??
          randomBytes(24).toString('hex'),
        graphVersion: mergePlain(meta['graphVersion'], current.meta.graphVersion),
      },
      website: {
        enabled: mergeEnabled(rec(input['website'])['enabled'], current.website.enabled),
      },
      messenger: {
        enabled: mergeEnabled(messenger['enabled'], current.messenger.enabled),
        pages,
      },
      instagram: {
        enabled: mergeEnabled(instagram['enabled'], current.instagram.enabled),
        igAccountId: mergePlain(instagram['igAccountId'], current.instagram.igAccountId),
        accessToken: mergeSecret(instagram['accessToken'], current.instagram.accessToken),
      },
      whatsapp: {
        enabled: mergeEnabled(whatsapp['enabled'], current.whatsapp.enabled),
        wabaId: mergePlain(whatsapp['wabaId'], current.whatsapp.wabaId),
        phoneNumberId: mergePlain(whatsapp['phoneNumberId'], current.whatsapp.phoneNumberId),
        accessToken: mergeSecret(whatsapp['accessToken'], current.whatsapp.accessToken),
        defaultTemplateName: mergePlain(
          whatsapp['defaultTemplateName'],
          current.whatsapp.defaultTemplateName,
        ),
        defaultTemplateLanguage: mergePlain(
          whatsapp['defaultTemplateLanguage'],
          current.whatsapp.defaultTemplateLanguage,
        ),
      },
      tiktok: {
        enabled: mergeEnabled(tiktok['enabled'], current.tiktok.enabled),
        appId: mergePlain(tiktok['appId'], current.tiktok.appId),
        clientSecret: mergeSecret(tiktok['clientSecret'], current.tiktok.clientSecret),
        accessToken: mergeSecret(tiktok['accessToken'], current.tiktok.accessToken),
        businessId: mergePlain(tiktok['businessId'], current.tiktok.businessId),
      },
    };

    if (next.meta.graphVersion && !/^v\d+\.\d+$/.test(next.meta.graphVersion)) {
      throw new BadRequestException('Meta Graph version must look like v24.0');
    }

    const encrypted = this.encryption.encrypt(JSON.stringify(next));
    await this.prisma.systemSetting.upsert({
      where: { key: INBOX_CHANNEL_APPS_SETTING },
      create: { key: INBOX_CHANNEL_APPS_SETTING, value: encrypted },
      update: { value: encrypted },
    });
    this.cached = { value: next, at: Date.now() };
    return this.settingsView();
  }
}
