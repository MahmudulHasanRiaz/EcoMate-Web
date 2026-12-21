import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { MediaService } from '../media/media.service';
import { MediaResolverService } from '../media/media-resolver.service';
import { CacheService } from '../cache/cache.service';
import { CachePurgeService } from '../cache-purge/cache-purge.service';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RequiresFeature } from '@ecomate/feature-flags';
import {
  resolveMetaDestinations,
  publicMetaDestinations,
  validateMetaDestinations,
} from '../tracking/destinations';
import {
  buildStarterFooter,
  findBrokenFooterItems,
  footerRefIds,
  migrateLegacyFooter,
  resolveFooterGroups,
  validateFooterConfig,
  type FooterConfig,
  type FooterEntityRef,
  type FooterPageRef,
} from './footer-config';
import * as nodemailer from 'nodemailer';

interface HeroSlide {
  image: string;
  link?: string;
  alt?: string;
}

interface StoreSystem {
  id: string;
  name: string;
  logo: string;
  display: 'name' | 'logo' | 'name+logo';
}

type CatalogImageRatioPreset = 'square' | '4-3' | '3-4' | '16-9';
type CatalogImageRatioScope = 'all' | 'product' | 'combo';
type CatalogImageRatioMode = 'preset' | 'custom';

interface CatalogImageRatio {
  mode: CatalogImageRatioMode;
  preset?: CatalogImageRatioPreset;
  custom?: { width: number; height: number };
  scope: CatalogImageRatioScope;
}

const DEFAULT_CATALOG_IMAGE_RATIO: CatalogImageRatio = {
  mode: 'preset',
  preset: 'square',
  scope: 'all',
};

function parseCatalogImageRatio(
  raw: string | undefined | null,
): CatalogImageRatio {
  if (!raw) return { ...DEFAULT_CATALOG_IMAGE_RATIO };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_CATALOG_IMAGE_RATIO };
  }
  if (!parsed || typeof parsed !== 'object')
    return { ...DEFAULT_CATALOG_IMAGE_RATIO };

  const obj = parsed as Record<string, unknown>;
  const scope: CatalogImageRatioScope =
    obj['scope'] === 'product' ||
    obj['scope'] === 'combo' ||
    obj['scope'] === 'all'
      ? obj['scope']
      : 'all';

  if (
    obj['mode'] === 'custom' &&
    obj['custom'] &&
    typeof obj['custom'] === 'object'
  ) {
    const custom = obj['custom'] as Record<string, unknown>;
    const w = Number(custom['width']);
    const h = Number(custom['height']);
    if (
      Number.isInteger(w) &&
      Number.isInteger(h) &&
      w > 0 &&
      h > 0 &&
      w <= 999 &&
      h <= 999
    ) {
      return { mode: 'custom', custom: { width: w, height: h }, scope };
    }
    return { ...DEFAULT_CATALOG_IMAGE_RATIO, scope };
  }

  if (obj['mode'] === 'preset') {
    const preset: CatalogImageRatioPreset =
      obj['preset'] === 'square' ||
      obj['preset'] === '4-3' ||
      obj['preset'] === '3-4' ||
      obj['preset'] === '16-9'
        ? obj['preset']
        : 'square';
    return { mode: 'preset', preset, scope };
  }

  return { ...DEFAULT_CATALOG_IMAGE_RATIO, scope };
}

function validateCatalogImageRatio(raw: string): CatalogImageRatio {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('catalogImageRatio must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new BadRequestException('catalogImageRatio must be an object');
  }
  const obj = parsed as Record<string, unknown>;
  const scope: CatalogImageRatioScope =
    obj['scope'] === 'product' ||
    obj['scope'] === 'combo' ||
    obj['scope'] === 'all'
      ? obj['scope']
      : 'all';

  if (obj['mode'] === 'custom') {
    if (!obj['custom'] || typeof obj['custom'] !== 'object') {
      throw new BadRequestException(
        'catalogImageRatio custom requires width and height',
      );
    }
    const custom = obj['custom'] as Record<string, unknown>;
    const w = Number(custom['width']);
    const h = Number(custom['height']);
    if (
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      w < 1 ||
      h < 1 ||
      w > 999 ||
      h > 999
    ) {
      throw new BadRequestException(
        'catalogImageRatio custom width and height must be integers between 1 and 999',
      );
    }
    return { mode: 'custom', custom: { width: w, height: h }, scope };
  }

  if (obj['mode'] === 'preset') {
    const preset: CatalogImageRatioPreset =
      obj['preset'] === 'square' ||
      obj['preset'] === '4-3' ||
      obj['preset'] === '3-4' ||
      obj['preset'] === '16-9'
        ? obj['preset']
        : 'square';
    return { mode: 'preset', preset, scope };
  }

  throw new BadRequestException(
    'catalogImageRatio mode must be "preset" or "custom"',
  );
}

// Canonical domain (SystemSetting `canonical_domain`) — THE centralized
// source for the storefront's public origin (sitemap, robots, canonical
// URLs, metadataBase). Rules mirror the storefront's isPublicHttpsOrigin
// (apps/storefront/lib/site-url.ts) exactly, so a value the backend
// accepts is one the storefront trusts: public https:// URL, NO port,
// no userinfo, never example.com, never an internal host. The parse
// result carries the precise reason so an invalid save fails with a 400
// naming the problem — a bad value must never be persisted.
type CanonicalDomainResult =
  | { ok: true; origin: string }
  | { ok: false; reason: string };

function isInternalCanonicalHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'backend' || h === 'localhost' || h === '127.0.0.1' || h === '::1')
    return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
  const m = h.match(/^172\.(\d+)\.\d+\.\d+$/);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function parseCanonicalDomain(raw: string): CanonicalDomainResult {
  const value = (raw || '').trim().replace(/\/$/, '');
  // Empty clears the setting (the storefront then falls back to the
  // deployment-derived domain / request host) — not an error.
  if (!value) return { ok: true, origin: '' };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return {
      ok: false,
      reason:
        'canonical_domain must be a valid URL, e.g. https://demo.ecomate.bd',
    };
  }
  if (u.protocol !== 'https:') {
    return {
      ok: false,
      reason: `canonical_domain must use https:// (got ${u.protocol}//${u.host})`,
    };
  }
  if (u.port) {
    return {
      ok: false,
      reason: `canonical_domain must not include a port (got :${u.port})`,
    };
  }
  if (!u.hostname) {
    return {
      ok: false,
      reason:
        'canonical_domain must include a domain, e.g. https://demo.ecomate.bd',
    };
  }
  if (u.hostname === 'example.com') {
    return {
      ok: false,
      reason:
        'canonical_domain must not be example.com — save the store’s real public domain',
    };
  }
  if (u.username || u.password) {
    return {
      ok: false,
      reason: 'canonical_domain must not include a username or password',
    };
  }
  if (isInternalCanonicalHostname(u.hostname)) {
    return {
      ok: false,
      reason: `canonical_domain must be a public domain, not an internal host (got ${u.hostname})`,
    };
  }
  // URL.origin normalises: lowercases the host, drops a default :443.
  return { ok: true, origin: u.origin };
}

function validateCanonicalDomain(raw: string): string {
  const parsed = parseCanonicalDomain(raw);
  if (!parsed.ok) throw new BadRequestException(parsed.reason);
  return parsed.origin;
}

// Effective canonical domain for the storefront-config payload: the
// saved `canonical_domain` value first; when unset, derive from the
// tenant's deployment domain (CLIENT_DOMAIN). Returns '' when neither
// yields a valid public https origin — the caller then omits the key
// and the storefront falls through to the request host.
function resolveCanonicalDomain(map: Record<string, string>): string {
  const saved = parseCanonicalDomain(map['canonical_domain'] || '');
  if (saved.ok && saved.origin) return saved.origin;
  const clientDomain = (process.env.CLIENT_DOMAIN || '').trim();
  if (!clientDomain) return '';
  const derived = parseCanonicalDomain(`https://${clientDomain}`);
  return derived.ok ? derived.origin : '';
}

/**
 * Keys the internal-website settings page may read/write through the
 * scoped storefront-settings endpoints (feature `storefront`).
 *
 * Boss rule: an internal-storefront holder manages their internal
 * website without holding `admin_settings`; only adding EXTERNAL
 * websites is licence-locked. The general GET/POST /system-settings
 * endpoints stay `admin_settings`-gated because getAll returns every
 * setting and set() writes any key — exempting them wholesale would
 * leak general/system/payments-adjacent keys. This list mirrors the
 * sections actually rendered by the admin storefront settings page
 * (apps/admin .../storefront/lib/categories.ts CATEGORIES): general,
 * smtp and courier-calibration sections are NOT part of that page and
 * stay behind their own gates.
 */
export const STOREFRONT_SETTING_KEYS: readonly string[] = [
  // identity-store
  'store_name',
  'store_tagline',
  'store_email',
  'store_phone',
  'store_address',
  'currency',
  'currency_symbol',
  // identity-brands
  'store_systems',
  // visuals-hero
  'hero_slides',
  'hero_secondary_banner',
  'hero_secondary_banner_alt',
  // visuals-footer
  'footer_description',
  'footer_copyright',
  // discovery-seo
  'seo_title',
  'seo_description',
  'seo_keywords',
  // discovery-social
  'social_facebook',
  'social_instagram',
  'social_youtube',
  'social_whatsapp',
  'social_messenger_username',
  // commerce-checkout
  'checkout_district_enabled',
  'checkout_thana_enabled',
  'checkout_district_required',
  'checkout_thana_required',
  'checkout_email_enabled',
  'checkout_email_required',
  // commerce-order
  'order_whatsapp',
  'order_call_number',
  'blocked_phone_message',
  // commerce-delivery-info
  'delivery_info_enabled',
  'delivery_info_title',
  'delivery_info_rows',
  // commerce-thank-you
  'thanks_page_title',
  'thanks_page_subtitle',
  'thanks_page_description',
  // catalog-display (default_variant_selected keeps its admin-only
  // role check inside writeSetting)
  'catalogImageRatio',
  'hide_oos_products',
  'default_variant_selected',
  'show_reviews',
];

const STOREFRONT_SETTING_KEY_SET: ReadonlySet<string> = new Set(
  STOREFRONT_SETTING_KEYS,
);

@Controller('system-settings')
export class SystemSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly mediaResolver: MediaResolverService,
    private readonly cache: CacheService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly cachePurge: CachePurgeService,
  ) {}

  @Get()
  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_settings')
  async getAll() {
    const settings = await this.prisma.systemSetting.findMany();
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    if (map['smtp_pass']) map['smtp_pass'] = '********';

    // SECRET REDACTION (Step 3). Provider access tokens must not be returned in a
    // list/read response — a settings dump, a support screenshot, or a browser
    // devtools capture would otherwise leak a credential that can write events
    // into a live ad dataset. Presence is reported instead (`*_set`), which is all
    // the editor needs. The write path treats an EMPTY submitted token as "keep the
    // stored one", so redacting here cannot wipe a working credential.
    for (const key of [
      'tracking_meta_access_token',
      'tracking_tiktok_access_token',
      'tracking_ga4_api_secret',
    ]) {
      if (map[key]) {
        map[`${key}_set`] = 'true';
        map[key] = '';
      }
    }

    // The destination array carries one token per destination; redact each in
    // place and expose `hasAccessToken` instead.
    if (map['tracking_meta_destinations']) {
      try {
        const parsed = JSON.parse(map['tracking_meta_destinations']);
        if (Array.isArray(parsed)) {
          map['tracking_meta_destinations'] = JSON.stringify(
            parsed.map((raw) => {
              if (!raw || typeof raw !== 'object') return raw;
              const entry = { ...(raw as Record<string, unknown>) };
              const token =
                typeof entry.accessToken === 'string' ? entry.accessToken : '';
              entry.hasAccessToken = !!token;
              entry.accessToken = '';
              return entry;
            }),
          );
        }
      } catch {
        // Malformed stored blob — leave it untouched; the resolver already falls
        // back to the legacy single-pixel settings at delivery time.
      }
    }

    return map;
  }

  @Public()
  @Get('branding')
  async getPublicBranding() {
    const settings = await this.prisma.systemSetting.findMany({
      where: {
        key: {
          in: [
            'store_name',
            'admin_title',
            'admin_favicon',
            'admin_tagline',
            'storefront_favicon',
            'storefront_og_image',
            'store_logo',
            'brand_primary',
            'seo_title',
            'seo_description',
          ],
        },
      },
    });
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    return {
      storeName: map['store_name'] || '',
      adminTitle: map['admin_title'] || '',
      adminFavicon: map['admin_favicon'] || '',
      adminTagline: map['admin_tagline'] || 'Admin Dashboard',
      storefrontFavicon: map['storefront_favicon'] || '',
      storefrontOgImage: map['storefront_og_image'] || '',
      storeLogo: map['store_logo'] || '',
      seoTitle: map['seo_title'] || '',
      seoDescription: map['seo_description'] || '',
      // Client brand colour for the admin accent (configured only;
      // empty = admin keeps its theme default).
      colors: {
        primary: map['brand_primary'] || '',
      },
    };
  }

  /**
   * Footer single source of truth. Resolution order:
   * 1. versioned typed config in menu_config.footer (configured or not)
   * 2. one-time migration of legacy columns + CMS showInFooter (persisted)
   * 3. content-aware starter defaults (never persisted until tenant saves)
   * Entity refs are batch-loaded — no N+1.
   */
  private async loadFooterState(menuConfigRaw: string | undefined): Promise<{
    config: FooterConfig;
    groups: ReturnType<typeof resolveFooterGroups>;
    brokenItemIds: string[];
  }> {
    let menuConfig: Record<string, any> = {};
    try {
      const parsed = JSON.parse(menuConfigRaw || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        menuConfig = parsed;
      }
    } catch {
      menuConfig = {};
    }

    const pageSelect = {
      id: true,
      slug: true,
      title: true,
      type: true,
      isActive: true,
      showInFooter: true,
      sortOrder: true,
      content: true,
      config: true,
    } as const;

    let config: FooterConfig | null = null;
    const storedFooter = menuConfig.footer;
    if (storedFooter && storedFooter.version === 1) {
      const validated = validateFooterConfig(storedFooter);
      if (validated.ok && validated.value) config = validated.value;
    }

    let allPages: FooterPageRef[] | null = null;
    if (!config) {
      try {
        allPages = (await this.prisma.cmsPage.findMany({
          select: pageSelect,
        })) as FooterPageRef[];
      } catch {
        // Footer must never take the whole storefront config down.
        allPages = [];
      }
      const migrated = migrateLegacyFooter(storedFooter?.columns, allPages);
      if (migrated) {
        config = migrated;
        // Persist the migration once so the builder becomes the source
        // of truth and CMS showInFooter stops competing. Best-effort:
        // a failed write still serves the migrated footer this request.
        try {
          const nextMenu = { ...menuConfig, footer: migrated };
          await this.prisma.systemSetting.upsert({
            where: { key: 'menu_config' },
            create: { key: 'menu_config', value: JSON.stringify(nextMenu) },
            update: { value: JSON.stringify(nextMenu) },
          });
        } catch {
          /* serve migrated config without persisting */
        }
      } else {
        config = buildStarterFooter(allPages);
      }
    }

    const { pageIds, categoryIds, brandIds } = footerRefIds(config);
    const safe = async <T,>(load: () => Promise<T[]>): Promise<T[]> => {
      try {
        return await load();
      } catch {
        return [];
      }
    };
    const [pages, categories, brands] = await Promise.all([
      allPages
        ? Promise.resolve(allPages.filter((pg) => pageIds.includes(pg.id)))
        : pageIds.length
          ? safe(
              () =>
                this.prisma.cmsPage.findMany({
                  where: { id: { in: pageIds } },
                  select: pageSelect,
                }) as Promise<FooterPageRef[]>,
            )
          : Promise.resolve([] as FooterPageRef[]),
      categoryIds.length
        ? safe(() =>
            this.prisma.category.findMany({
              where: { id: { in: categoryIds } },
              select: { id: true, name: true, slug: true, isActive: true },
            }),
          )
        : Promise.resolve([] as FooterEntityRef[]),
      brandIds.length
        ? safe(() =>
            this.prisma.brand.findMany({
              where: { id: { in: brandIds } },
              select: { id: true, name: true, slug: true, isActive: true },
            }),
          )
        : Promise.resolve([] as FooterEntityRef[]),
    ]);

    const groups = resolveFooterGroups(config, {
      pages: new Map(pages.map((pg) => [pg.id, pg])),
      categories: new Map(categories.map((c) => [c.id, c])),
      brands: new Map(brands.map((b) => [b.id, b])),
    });
    const brokenItemIds = findBrokenFooterItems(config, {
      pageIds: new Set(pages.map((pg) => pg.id)),
      categoryIds: new Set(categories.map((c) => c.id)),
      brandIds: new Set(brands.map((b) => b.id)),
    });
    return { config, groups, brokenItemIds };
  }

  /** Admin footer builder state: editable config + broken-ref warnings. */
  @Get('footer-config')
  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_settings')
  async getFooterConfig(@Query('defaults') defaults?: string) {
    if (defaults === '1') {
      const pages = (await this.prisma.cmsPage.findMany({
        select: {
          id: true,
          slug: true,
          title: true,
          type: true,
          isActive: true,
          showInFooter: true,
          sortOrder: true,
          content: true,
          config: true,
        },
      })) as FooterPageRef[];
      return { config: buildStarterFooter(pages), brokenItemIds: [] as string[] };
    }
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: 'menu_config' },
    });
    const state = await this.loadFooterState(row?.value);
    return { config: state.config, brokenItemIds: state.brokenItemIds };
  }

  /**
   * Effective licence features for the public storefront config.
   * Attached FRESH on every response (never baked into the Redis-cached
   * config): a licence sync that adds/removes a feature (e.g.
   * storefront_wishlist) must show on the storefront without a manual
   * cache purge. Previously the payload had no licenseFeatures at all,
   * so the client-side config fetch could wipe the SSR-merged set and
   * the wishlist stayed locked at 119/119 until purge.
   */
  private effectiveLicenseFeatures(): string[] {
    if (process.env.SKIP_LICENSE_CHECK === 'true') return ['*'];
    return this.featureFlags.getActiveFeatures?.() ?? [];
  }

  @Public()
  @Get('storefront')
  async getStorefrontConfig() {
    const cached = await this.cache.get<any>('storefront:config');
    if (cached) {
      return { ...cached, licenseFeatures: this.effectiveLicenseFeatures() };
    }

    let result: any;
    try {
      const settings = await this.prisma.systemSetting.findMany();
      const map: Record<string, string> = {};
      for (const s of settings) map[s.key] = s.value;

      const parseJson = <T>(val: string, fallback: T): T => {
        try {
          return JSON.parse(val);
        } catch {
          return fallback;
        }
      };

      let heroSlides: HeroSlide[] = [];
      try {
        heroSlides = JSON.parse(map['hero_slides'] || '[]');
      } catch {
        heroSlides = [];
      }

      const systems = parseJson<StoreSystem[]>(
        map['store_systems'] || '[]',
        [],
      );

      // Shipping mode
      const shippingMode = map['shipping_mode'] || 'auto_district';

      // Get active shipping options
      let shippingOptions: {
        id: string;
        name: string;
        amount: number;
        sortOrder: number;
      }[] = [];
      try {
        const opts = await this.prisma.shippingOption.findMany({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { id: true, name: true, amount: true, sortOrder: true },
        });
        shippingOptions = opts.map((o) => ({ ...o, amount: Number(o.amount) }));
      } catch {}

      // Get active zone groups
      let shippingZones: {
        id: string;
        type: string;
        amount: number | null;
        districts: string[];
        label: string | null;
      }[] = [];
      try {
        const zones = await this.prisma.shippingZoneGroup.findMany({
          where: { isActive: true },
          select: {
            id: true,
            type: true,
            amount: true,
            districts: true,
            label: true,
          },
        });
        shippingZones = zones.map((z) => ({
          ...z,
          amount: z.amount ? Number(z.amount) : null,
          districts: z.districts as string[],
        }));
      } catch {}

      let homepageSections: any[] = [];
      try {
        homepageSections = JSON.parse(map['homepage_sections'] || '[]');
      } catch {
        homepageSections = [];
      }
      if (!Array.isArray(homepageSections) || homepageSections.length === 0) {
        homepageSections = [
          {
            id: '1',
            title: 'Featured Gadgets',
            type: 'featured',
            limit: 4,
            enabled: true,
          },
          {
            id: '2',
            title: 'New Arrivals',
            type: 'new_arrivals',
            limit: 4,
            enabled: true,
          },
          {
            id: '3',
            title: 'Popular Items',
            type: 'popular',
            limit: 4,
            enabled: true,
          },
        ];
      }

      const canonicalDomain = resolveCanonicalDomain(map);
      const footerState = await this.loadFooterState(map['menu_config']);

      const result = {
        storefrontUrl:
          map['storefront_url'] ||
          process.env.STOREFRONT_URL ||
          (process.env.CLIENT_DOMAIN ? `https://${process.env.CLIENT_DOMAIN}` : 'http://localhost:3000'),
        // Canonical domain — THE centralized source for the storefront's
        // public origin (sitemap, robots, canonical URLs, metadataBase).
        // A saved value wins. When unset, DERIVE from CLIENT_DOMAIN so
        // live tenants keep a correct canonical with ZERO action
        // (auto-seed on read — deliberately never persisted, so a wrong
        // deploy-time value can never pin a bad canonical; the
        // storefront re-validates before use and falls through to the
        // request host when nothing here parses). Omitted entirely when
        // neither a saved nor a derivable value exists.
        ...(canonicalDomain ? { canonicalDomain } : {}),
        // Search-engine indexing (D7): one flag drives robots + sitemap +
        // layout meta in lockstep. The key is present only when the tenant
        // has it stored — a missing key (pre-toggle backend) means the
        // storefront keeps its historic ON behaviour; only an explicit
        // 'false' turns indexing off. Fresh tenants are seeded 'false',
        // existing tenants were backfilled 'true' (migration
        // 20261113160000).
        ...(map['search_engine_indexing'] !== undefined
          ? { searchIndexingEnabled: map['search_engine_indexing'] === 'true' }
          : {}),
        homepageSections,
        store: {
          name: map['store_name'] || 'EcoMate',
          tagline: map['store_tagline'] || '',
          email: map['store_email'] || '',
          phone: map['store_phone'] || '',
          address: map['store_address'] || '',
        },
        systems,
        currency: {
          code: map['currency'] || 'BDT',
          symbol: map['currency_symbol'] || '৳',
        },
        delivery: {
          charge: parseFloat(map['delivery_charge'] || '0'),
          freeDeliveryMin: parseFloat(map['free_delivery_min'] || '0'),
        },
        hero: {
          slides: heroSlides,
          secondaryBanner: map['hero_secondary_banner'] || '',
          secondaryBannerAlt: map['hero_secondary_banner_alt'] || '',
        },
        social: {
          facebook: map['social_facebook'] || '',
          instagram: map['social_instagram'] || '',
          youtube: map['social_youtube'] || '',
          whatsapp: map['social_whatsapp'] || '',
          messengerUsername: map['social_messenger_username'] || '',
        },
        order: {
          whatsapp: map['order_whatsapp'] || '',
          callNumber: map['order_call_number'] || '',
          blockedPhoneMessage:
            map['blocked_phone_message'] ||
            'This phone number has been blocked. Please contact support.',
        },
        branding: {
          storefrontFavicon: map['storefront_favicon'] || '',
          storefrontOgImage: map['storefront_og_image'] || '',
          storeLogo: map['store_logo'] || '',
          adminTitle: map['admin_title'] || '',
          adminFavicon: map['admin_favicon'] || '',
          adminTagline: map['admin_tagline'] || '',
          colors: {
            primary: map['brand_primary'] || '#1446CB',
            primaryDark: map['brand_primary_dark'] || '#0F3497',
            accent: map['brand_accent'] || '#E77250',
            text: map['brand_text'] || '#0a0a0a',
            background: map['brand_bg'] || '#FFFFFF',
            success: map['brand_success'] || '#22C55E',
            danger: map['brand_danger'] || '#EF4444',
            border: map['brand_border'] || '#E5E7EB',
            shadowSoft:
              map['brand_shadow_soft'] || '0 8px 25px rgba(20,70,203,0.15)',
            shadowStrong:
              map['brand_shadow_strong'] ||
              '0 15px 45px -5px rgba(20,70,203,0.6)',
          },
        },
        seo: {
          title: map['seo_title'] || '',
          description: map['seo_description'] || '',
          keywords: map['seo_keywords'] || '',
        },
        footer: {
          description: map['footer_description'] || '',
          copyright: map['footer_copyright'] || '',
        },
        about: {
          text: map['about_us_text'] || '',
        },
        shipping: {
          info: map['shipping_info'] || '',
        },
        payment: {
          info: map['payment_info'] || '',
        },
        meta: {
          pixelEnabled:
            this.featureFlags.canUse('integration_meta') &&
            (map['tracking_meta_enabled'] || map['meta_pixel_enabled']) ===
              'true',
          // Legacy single-pixel field, retained for backward compatibility with
          // existing consumers. New code reads `pixelIds`.
          pixelId: this.featureFlags.canUse('integration_meta')
            ? map['tracking_meta_pixel_id'] || process.env.META_PIXEL_ID || ''
            : '',
          // Step 3 — multi-pixel browser fan-out. PUBLIC DATA ONLY: this is the
          // browser-safe projection (id/label/pixelId) of the same destination
          // list the server dispatcher uses, resolved by the SAME shared function
          // so the browser can never initialize a pixel the server does not
          // deliver to. Access tokens are structurally excluded from this shape
          // and must never be added to it.
          pixelIds: !this.featureFlags.canUse('integration_meta')
            ? []
            : publicMetaDestinations(
            resolveMetaDestinations(
              map['tracking_meta_destinations'],
              map['tracking_meta_pixel_id'] || process.env.META_PIXEL_ID,
              map['tracking_meta_access_token'] || process.env.META_ACCESS_TOKEN,
            ),
            ).map((d) => d.pixelId),
          purchaseMode: map['tracking_meta_purchase_mode'] || 'instant',
          validatedStatus: map['tracking_meta_validated_status'] || '',
        },
        tiktok: {
          pixelEnabled:
            this.featureFlags.canUse('integration_tiktok') &&
            (map['tracking_tiktok_enabled'] || map['tiktok_pixel_enabled']) ===
              'true',
          pixelCode: this.featureFlags.canUse('integration_tiktok')
            ? map['tracking_tiktok_pixel_code'] ||
              process.env.TIKTOK_PIXEL_CODE ||
              ''
            : '',
          purchaseMode: map['tracking_tiktok_purchase_mode'] || 'instant',
          validatedStatus: map['tracking_tiktok_validated_status'] || '',
        },
        menu: (() => {
          const menuConfig = parseJson<{
            header?: {
              mode?: string;
              showAllCategories?: boolean;
              excludedCategories?: string[];
              items?: any[];
            };
            mobile?: {
              mode?: string;
              showAllCategories?: boolean;
              excludedCategories?: string[];
              items?: any[];
            };
            footer?: { columns?: any[] };
          }>(map['menu_config'], {});
          return {
            header: menuConfig.header || {
              mode: 'include',
              showAllCategories: false,
              excludedCategories: [],
              items: [],
            },
            mobile: menuConfig.mobile || {
              mode: 'include',
              showAllCategories: false,
              excludedCategories: [],
              items: [],
            },
            footer: {
              version: 1,
              configured: footerState.config.configured,
              groups: footerState.groups,
              // Back-compat alias for older storefront builds during deploy.
              columns: footerState.groups,
            },
          };
        })(),
        faq: {
          items: parseJson<{ question: string; answer: string }[]>(
            map['faq_items'] || '[]',
            [],
          ),
        },
        hours: {
          label: map['hours_label'] || 'Sat-Thu 10AM-10PM, Fri 3PM-10PM',
          details: parseJson<{ day: string; time: string }[]>(
            map['hours_details'] || '[]',
            [],
          ),
        },
        company: {
          name: map['company_name'] || '',
          registration: map['company_registration'] || '',
          certifications: map['company_certifications'] || '',
          teamSize: map['company_team_size'] || '',
          ceoName: map['company_ceo_name'] || '',
        },
        checkout: {
          districtEnabled: map['checkout_district_enabled'] !== 'false',
          thanaEnabled: map['checkout_thana_enabled'] !== 'false',
          districtRequired: map['checkout_district_required'] === 'true',
          thanaRequired: map['checkout_thana_required'] === 'true',
          // Email collection (approved requirement): enabled default true
          // (field shown), required default false (optional).
          emailEnabled: map['checkout_email_enabled'] !== 'false',
          emailRequired: map['checkout_email_required'] === 'true',
          paymentOptions: await (async () => {
            const paymentOptions: Record<string, boolean> = {
              FULL_PAYMENT: true,
              PARTIAL_PAYMENT: true,
              CASH_ON_DELIVERY: true,
            };
            try {
              const opts = await this.prisma.paymentOption.findMany({
                select: { type: true, enabled: true },
              });
              for (const o of opts) {
                paymentOptions[o.type] = o.enabled;
              }
              if (!this.featureFlags.canUse('gateway_cod')) {
                paymentOptions.CASH_ON_DELIVERY = false;
              }
            } catch {}
            return paymentOptions;
          })(),
        },
        shippingMode,
        shippingOptions,
        shippingZones,
        districtCharges: parseJson<Record<string, number>>(
          map['district_charges'] || '{}',
          {},
        ),
        catalogImageRatio: parseCatalogImageRatio(map['catalogImageRatio']),
        features: {
          sizeChart:
            map['size_chart_enabled'] === 'true' &&
            this.featureFlags.canUse('admin_size_charts'),
          hideOosFromArchive: map['hide_oos_products'] === 'true',
          maintenanceMode: map['maintenance_mode'] === 'true',
          defaultVariantSelected: map['default_variant_selected'] !== 'false',
          showReviews:
            map['show_reviews'] !== 'false' &&
            this.featureFlags.canUse('storefront_reviews'),
        },
        thankYou: {
          title: map['thanks_page_title'] || '',
          subtitle: map['thanks_page_subtitle'] || '',
          description: map['thanks_page_description'] || '',
        },
        deliveryInfo: (() => {
          const fallback = [
            { label: 'Inside Dhaka', value: '1–2 business days' },
            { label: 'Outside Dhaka', value: '3–5 business days' },
            { label: 'Payment', value: 'Cash on Delivery' },
          ];
          // Key never configured → out-of-box defaults. Key present but
          // empty/invalid → honor it (empty hides the card, invalid falls
          // back) so "খালি/off → hidden" holds once an admin touches settings.
          const rowsRaw = map['delivery_info_rows'];
          const parsed =
            rowsRaw === undefined
              ? fallback
              : parseJson<{ label: string; value: string }[]>(rowsRaw, fallback);
          const rows = parsed
            .filter(
              (r) =>
                r &&
                typeof r.label === 'string' &&
                r.label.trim() &&
                typeof r.value === 'string' &&
                r.value.trim(),
            )
            .map((r) => ({ label: r.label.trim(), value: r.value.trim() }));
          const enabledRaw = map['delivery_info_enabled'];
          return {
            enabled: enabledRaw === undefined ? true : enabledRaw === 'true',
            title: map['delivery_info_title'] || '',
            rows,
          };
        })(),
        playStoreUrl: map['play_store_url'] || '',
        appStoreUrl: map['app_store_url'] || '',
        storefrontPlayStoreUrl: map['storefront_play_store_url'] || '',
        storefrontAppStoreUrl: map['storefront_app_store_url'] || '',
        adminPlayStoreUrl: map['admin_play_store_url'] || '',
        adminAppStoreUrl: map['admin_app_store_url'] || '',
        posPlayStoreUrl: map['pos_play_store_url'] || '',
        posAppStoreUrl: map['pos_app_store_url'] || '',
      };
      const heroImageUrls = [
        ...heroSlides.map(s => s.image).filter(Boolean),
        map['hero_secondary_banner'] || '',
        map['storefront_favicon'] || '',
        map['storefront_og_image'] || '',
        map['store_logo'] || '',
      ].filter(Boolean);

      if (heroImageUrls.length > 0) {
        (result as any)._mediaMeta = await this.mediaResolver.resolve(heroImageUrls);
      }

      await this.cache.set('storefront:config', result);
      return { ...result, licenseFeatures: this.effectiveLicenseFeatures() };
    } catch {
      const stale = await this.cache.getStale<any>('storefront:config');
      if (stale) {
        return { ...stale, licenseFeatures: this.effectiveLicenseFeatures() };
      }
      throw new InternalServerErrorException(
        'Failed to load storefront configuration',
      );
    }
  }

  @Public()
  @Get('admin-manifest')
  async getAdminManifest() {
    const hasMobileDistro = this.featureFlags.canUse('mobile_distribution');
    if (!hasMobileDistro) {
      return {
        name: 'EcoMate Admin',
        short_name: 'EcoMate Admin',
        description: 'Admin dashboard',
        start_url: '/admin/',
        display: 'browser',
        background_color: '#ffffff',
        theme_color: '#1446CB',
      };
    }
    const settings = await this.prisma.systemSetting.findMany({
      where: {
        key: { in: ['store_name', 'admin_favicon', 'brand_primary', 'brand_bg'] },
      },
    });
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    const favicon = map['admin_favicon'] || '/images/favicon.png';
    return {
      name: map['store_name'] || 'EcoMate Admin',
      short_name: map['store_name'] || 'EcoMate Admin',
      description: 'Admin dashboard',
      start_url: '/admin/',
      scope: '/admin/',
      display: 'standalone',
      display_override: ['window-controls-overlay', 'standalone'],
      background_color: map['brand_bg'] || '#ffffff',
      theme_color: map['brand_primary'] || '#1446CB',
      orientation: 'portrait-primary',
      categories: ['business', 'ecommerce'],
      lang: 'en',
      icons: [
        { src: favicon, sizes: '192x192', type: 'image/png' },
        { src: favicon, sizes: '512x512', type: 'image/png' },
        { src: favicon, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    };
  }

  @Public()
  @Get('pos-manifest')
  async getPosManifest() {
    const hasMobileDistro = this.featureFlags.canUse('mobile_distribution');
    if (!hasMobileDistro) {
      return {
        name: 'EcoMate POS',
        short_name: 'EcoMate POS',
        description: 'Point of Sale terminal',
        start_url: '/pos/',
        display: 'browser',
        background_color: '#ffffff',
        theme_color: '#1446CB',
      };
    }
    const settings = await this.prisma.systemSetting.findMany({
      where: {
        key: { in: ['store_name', 'admin_favicon', 'brand_primary', 'brand_bg'] },
      },
    });
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    const favicon = map['admin_favicon'] || '/images/favicon.png';
    return {
      name: (map['store_name'] || 'EcoMate') + ' POS',
      short_name: (map['store_name'] || 'EcoMate') + ' POS',
      description: 'Point of Sale terminal',
      start_url: '/pos/',
      scope: '/pos/',
      display: 'standalone',
      display_override: ['window-controls-overlay', 'standalone'],
      background_color: map['brand_bg'] || '#ffffff',
      theme_color: map['brand_primary'] || '#1446CB',
      orientation: 'portrait-primary',
      categories: ['business', 'ecommerce'],
      lang: 'en',
      icons: [
        { src: favicon, sizes: '192x192', type: 'image/png' },
        { src: favicon, sizes: '512x512', type: 'image/png' },
        { src: favicon, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    };
  }

  @Public()
  @Get('inventory-enabled')
  async getInventoryEnabled() {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { key: 'inventory_enabled' },
    });
    return { enabled: setting?.value === 'true' };
  }

  @Get('storage')
  @Permissions('view_system_settings')
  @RequiresFeature('s3_storage')
  async getStorageConfig() {
    return this.storage.getConfig();
  }

  /**
   * Scoped read for the internal-website settings page: allowlisted
   * storefront keys only, gated on the internal storefront feature
   * itself (not admin_settings). Distinct from the public
   * GET /system-settings/storefront config payload above.
   */
  @Get('storefront-settings')
  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('storefront')
  async getStorefrontSettings() {
    const settings = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...STOREFRONT_SETTING_KEYS] } },
    });
    const map: Record<string, string> = {};
    for (const s of settings) {
      // Defence in depth: never return a non-allowlisted key even if
      // the query above is loosened later.
      if (STOREFRONT_SETTING_KEY_SET.has(s.key)) map[s.key] = s.value;
    }
    return map;
  }

  /**
   * Scoped write twin of getStorefrontSettings: any non-allowlisted
   * key is rejected, so this endpoint can never become a back door
   * into general/system/payments/smtp settings. Allowlisted writes
   * share writeSetting() with the admin_settings endpoint, so
   * validation, media sync, cache purge and the admin-only
   * default_variant_selected role check all still apply.
   */
  @Post('storefront-settings/:key')
  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('storefront')
  async setStorefrontSetting(
    @Param('key') key: string,
    @Body() body: { value: string },
    @CurrentUser() user?: { role?: string },
  ) {
    if (!STOREFRONT_SETTING_KEY_SET.has(key)) {
      throw new ForbiddenException(
        `Setting "${key}" is not a storefront setting`,
      );
    }
    return this.writeSetting(key, body, user);
  }

  @Post(':key')
  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_settings')
  async set(
    @Param('key') key: string,
    @Body() body: { value: string },
    @CurrentUser() user?: { role?: string },
  ) {
    return this.writeSetting(key, body, user);
  }

  private async writeSetting(
    key: string,
    body: { value: string },
    user?: { role?: string },
  ) {
    if (!key || typeof key !== 'string' || !key.trim()) {
      throw new BadRequestException('key must be a non-empty string');
    }
    // payments.* keys arm payment-edit / auto-verify behavior (PUT /orders/:id,
    // staff verification queue). Employees with admin_settings must not flip
    // them — admin-only, mirroring the SMTP precedent below. Other keys keep
    // the existing employee-inclusive authz.
    // Default variant selection is a store-wide storefront behaviour:
    // admin-only (never a per-customer preference), mirroring payments.*.
    if (key === 'default_variant_selected') {
      const role = user?.role;
      if (role !== 'superadmin' && role !== 'admin') {
        throw new ForbiddenException(
          'Only admins may change the default variant selection setting',
        );
      }
      if (body.value !== 'true' && body.value !== 'false') {
        throw new BadRequestException(
          'default_variant_selected must be true or false',
        );
      }
    }
    if (key.startsWith('payments.')) {
      const role = user?.role;
      if (role !== 'superadmin' && role !== 'admin') {
        throw new ForbiddenException(
          'Only admins may change payment settings',
        );
      }
    }
    // Per-platform licence write gate for the client-configurable tracking
    // integrations (GA4 / Google Ads / Clarity / Meta / TikTok), R2 storage
    // (s3_storage) and CMS menu/homepage (admin_cms). The admin UI shows
    // these locked+upgrade when unlicensed; this is the server-side
    // backstop so a direct API call cannot configure a surface the licence
    // does not include. Legacy licences keep Meta/TikTok via defaultOpen
    // grandfathering (2026-12-18 audit).
    const gatedKeyFeature = key.startsWith('tracking_ga4')
      ? 'integration_ga4'
      : key.startsWith('tracking_clarity')
        ? 'integration_clarity'
        : key.startsWith('tracking_google_ads')
          ? 'integration_google_ads'
          : key.startsWith('tracking_meta') || key === 'meta_pixel_enabled'
            ? 'integration_meta'
            : key.startsWith('tracking_tiktok') || key === 'tiktok_pixel_enabled'
              ? 'integration_tiktok'
              : key.startsWith('smtp_')
                ? 'smtp_server'
                : key.startsWith('storage_r2_')
                  ? 's3_storage'
                  : key === 'menu_config' || key.startsWith('homepage_')
                    ? 'admin_cms'
                    : null;
    if (gatedKeyFeature && !this.featureFlags.canUse(gatedKeyFeature)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'FEATURE_NOT_INCLUDED',
        feature: gatedKeyFeature,
        message: `Feature "${gatedKeyFeature}" is not included in your plan`,
      });
    }
    // Canonical domain is superadmin-only: it decides what every
    // crawler sees as this store's origin — a wrong value poisons the
    // sitemap, robots and every canonical at once.
    if (key === 'canonical_domain' && user?.role !== 'superadmin') {
      throw new ForbiddenException(
        'Only superadmins may change the canonical domain',
      );
    }
    let value = body.value ?? '';

    // Masked-secret convention: an EMPTY submitted value for a redacted secret
    // means "keep the stored one" (the GET handler never returns the token). This
    // is what makes redaction non-destructive.
    if (
      value === '' &&
      (key === 'tracking_meta_access_token' ||
        key === 'tracking_tiktok_access_token' ||
        key === 'tracking_ga4_api_secret')
    ) {
      const stored = await this.prisma.systemSetting.findUnique({
        where: { key },
      });
      if (stored?.value) value = stored.value;
    }

    // Step 3 — Meta destination validation + secret-preserving merge.
    //
    // The destination array is a JSON settings blob with no DB-level constraint,
    // so THIS is the only place its invariants can be enforced: immutable unique
    // ids, a pixel id per live destination, a token per enabled destination, and a
    // cap of 10. Rejecting here also prevents a malformed array from silently
    // zeroing Meta delivery.
    //
    // SECRET HANDLING: list/read responses mask `accessToken` (see the GET
    // handler), so the editor submits an EMPTY token for a destination it did not
    // change. An empty submitted token therefore means "keep the stored one" — it
    // must never wipe a working credential. A destination id that does not yet
    // exist with an empty token is a real validation error (reported below).
    if (key === 'tracking_meta_destinations') {
      // An empty value is a legitimate "no destinations configured" state — the
      // resolver falls back to the legacy single-pixel settings. Only a non-empty
      // value is parsed and validated.
      if (value.trim() === '') {
        value = '';
      } else {
        let parsed: unknown;
        try {
          parsed = JSON.parse(value);
        } catch {
          throw new BadRequestException(
            'tracking_meta_destinations must be valid JSON',
          );
        }

        const stored = await this.prisma.systemSetting.findUnique({
          where: { key },
        });
        const storedDestinations = stored?.value
          ? resolveMetaDestinations(stored.value, null, null)
          : [];
        const storedTokenById = new Map(
          storedDestinations.map((d) => [d.id, d.accessToken]),
        );

        if (Array.isArray(parsed)) {
          parsed = parsed.map((raw) => {
            if (!raw || typeof raw !== 'object') return raw;
            const entry = { ...(raw as Record<string, unknown>) };
            const id = typeof entry.id === 'string' ? entry.id : '';
            const submittedToken =
              typeof entry.accessToken === 'string' ? entry.accessToken : '';
            if (!submittedToken && storedTokenById.get(id)) {
              entry.accessToken = storedTokenById.get(id);
            }
            return entry;
          });
        }

        const result = validateMetaDestinations(parsed);
        if (!result.ok) {
          throw new BadRequestException(result.errors.join('; '));
        }
        value = JSON.stringify(result.value);
      }
    }

    // Library-sync any media URLs embedded in the setting being written.
    if (key === 'hero_slides') {
      let slides: HeroSlide[] = [];
      try {
        slides = JSON.parse(value);
        if (!Array.isArray(slides)) slides = [];
      } catch {
        slides = [];
      }
      const urls = slides.map((s) => s?.image).filter((u): u is string => !!u);
      if (urls.length) {
        const synced = await this.media.syncEntityImages(
          'storefront',
          'hero_slides',
          urls,
        );
        let idx = 0;
        slides = slides.map((s) =>
          s?.image ? { ...s, image: synced[idx++] || s.image } : s,
        );
      } else {
        await this.media.detachAll('storefront', 'hero_slides');
      }
      value = JSON.stringify(slides);
    } else if (key === 'hero_secondary_banner') {
      if (value) {
        const [synced] = await this.media.syncEntityImages(
          'storefront',
          'hero_secondary_banner',
          [value],
        );
        if (synced) value = synced;
      } else {
        await this.media.detachAll('storefront', 'hero_secondary_banner');
      }
    } else if (key === 'store_systems') {
      let systems: StoreSystem[] = [];
      try {
        systems = JSON.parse(value);
        if (!Array.isArray(systems)) systems = [];
      } catch {
        systems = [];
      }
      const urls = systems.map((s) => s?.logo).filter((u): u is string => !!u);
      if (urls.length) {
        const synced = await this.media.syncEntityImages(
          'storefront',
          'store_systems',
          urls,
        );
        let idx = 0;
        systems = systems.map((s) =>
          s?.logo ? { ...s, logo: synced[idx++] || s.logo } : s,
        );
      } else {
        await this.media.detachAll('storefront', 'store_systems');
      }
      value = JSON.stringify(systems);
    } else if (key === 'catalogImageRatio') {
      value = JSON.stringify(validateCatalogImageRatio(value));
    } else if (key === 'canonical_domain') {
      // Strict validation + normalisation (trailing slash stripped,
      // host lowercased, default :443 dropped). '' clears the setting —
      // the storefront then falls back to the deployment-derived domain.
      value = validateCanonicalDomain(value);
    }

    // Indexing-ON guard (owner decision): search indexing may only be
    // turned ON once a canonical domain has been EXPLICITLY saved in
    // Settings → General → Canonical Domain. The guard fires only on an
    // OFF→ON transition (stored value explicitly 'false'): a re-save of
    // 'true', a missing stored row (historic ON behaviour), and turning
    // OFF are all allowed. resolveCanonicalDomain()'s CLIENT_DOMAIN
    // derive does NOT satisfy the guard — only a saved row does, parsed
    // with the same parseCanonicalDomain() that validates saves (so an
    // invalid/legacy stored value counts as not saved).
    if (key === 'search_engine_indexing' && value === 'true') {
      const stored = await this.prisma.systemSetting.findUnique({
        where: { key: 'search_engine_indexing' },
      });
      if (stored?.value === 'false') {
        const savedDomain = await this.prisma.systemSetting.findUnique({
          where: { key: 'canonical_domain' },
        });
        const parsed = parseCanonicalDomain(savedDomain?.value || '');
        if (!parsed.ok || !parsed.origin) {
          throw new BadRequestException(
            'Search indexing can only be turned on after a canonical domain is saved in Settings → General → Canonical Domain.',
          );
        }
      }
    }

    if (key === 'menu_config') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value || '{}');
      } catch {
        throw new BadRequestException('menu_config must be valid JSON');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new BadRequestException('menu_config must be an object');
      }
      const footer = (parsed as Record<string, unknown>).footer;
      if (footer !== undefined) {
        const validated = validateFooterConfig(footer);
        if (!validated.ok || !validated.value) {
          throw new BadRequestException(validated.errors.join('; '));
        }
        // Tenant-ref existence (batch): a footer may only reference this
        // store's own pages/categories/brands.
        const { pageIds, categoryIds, brandIds } = footerRefIds(validated.value);
        const [pages, categories, brands] = await Promise.all([
          pageIds.length
            ? this.prisma.cmsPage.findMany({
                where: { id: { in: pageIds } },
                select: { id: true },
              })
            : Promise.resolve([]),
          categoryIds.length
            ? this.prisma.category.findMany({
                where: { id: { in: categoryIds } },
                select: { id: true },
              })
            : Promise.resolve([]),
          brandIds.length
            ? this.prisma.brand.findMany({
                where: { id: { in: brandIds } },
                select: { id: true },
              })
            : Promise.resolve([]),
        ]);
        const broken = findBrokenFooterItems(validated.value, {
          pageIds: new Set(pages.map((r) => r.id)),
          categoryIds: new Set(categories.map((r) => r.id)),
          brandIds: new Set(brands.map((r) => r.id)),
        });
        if (broken.length) {
          throw new BadRequestException(
            'Footer references pages, categories or brands that no longer exist. Remove the highlighted items and save again.',
          );
        }
        (parsed as Record<string, unknown>).footer = validated.value;
        value = JSON.stringify(parsed);
      }
    }

    await this.prisma.systemSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
    await this.cache.delete('storefront:config');
    if (key === 'canonical_domain' || key === 'menu_config') {
      // Best-effort on-demand invalidation of the storefront's
      // sitemap/robots caches — the same call the Purge-all button
      // makes (POST /api/revalidate, tags products,config). Never fails
      // the save: revalidateStorefront reports instead of throwing, and
      // when REVALIDATION_SECRET is unset it is an immediate no-op —
      // the storefront then picks the change up via its 60s config
      // revalidate (pages/metadata) and 1h sitemap revalidate.
      void this.cachePurge.revalidateStorefront();
    }
    return { key, value };
  }

  @Get('smtp')
  @Permissions('view_system_settings')
  @RequiresFeature('smtp_server')
  async getSmtpSettings() {
    const keys = [
      'smtp_host',
      'smtp_port',
      'smtp_user',
      'smtp_pass',
      'smtp_from_email',
      'smtp_from_name',
    ];
    const settings = await this.prisma.systemSetting.findMany({
      where: { key: { in: keys } },
    });
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    if (map['smtp_pass']) map['smtp_pass'] = '********';
    return map;
  }

  @Put('smtp')
  @Permissions('edit_system_settings')
  @RequiresFeature('smtp_server')
  async updateSmtpSettings(@Body() body: Record<string, string>) {
    const allowedKeys = [
      'smtp_host',
      'smtp_port',
      'smtp_user',
      'smtp_pass',
      'smtp_from_email',
      'smtp_from_name',
    ];
    const hasKey = allowedKeys.some((k) => body[k] !== undefined);
    if (!hasKey) {
      throw new BadRequestException(
        'At least one valid SMTP field must be provided',
      );
    }
    for (const key of allowedKeys) {
      if (body[key] !== undefined) {
        await this.prisma.systemSetting.upsert({
          where: { key },
          create: { key, value: body[key] },
          update: { value: body[key] },
        });
      }
    }
    return { success: true };
  }

  @Post('smtp/test')
  @Permissions('edit_system_settings')
  @RequiresFeature('smtp_server')
  async testSmtp() {
    const keys = [
      'smtp_host',
      'smtp_port',
      'smtp_user',
      'smtp_pass',
      'smtp_from_email',
      'smtp_from_name',
    ];
    const settings = await this.prisma.systemSetting.findMany({
      where: { key: { in: keys } },
    });
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;

    if (!map['smtp_host']) {
      throw new BadRequestException('SMTP not configured');
    }

    const transporter = nodemailer.createTransport({
      host: map['smtp_host'],
      port: parseInt(map['smtp_port'] || '587'),
      secure: map['smtp_port'] === '465',
      auth: map['smtp_user']
        ? {
            user: map['smtp_user'],
            pass: map['smtp_pass'] || '',
          }
        : undefined,
    });

    try {
      await transporter.verify();
    } catch (err) {
      throw new BadRequestException(
        `SMTP verification failed: ${(err as Error).message}`,
      );
    }
    return { success: true, message: 'SMTP connection verified' };
  }
}
