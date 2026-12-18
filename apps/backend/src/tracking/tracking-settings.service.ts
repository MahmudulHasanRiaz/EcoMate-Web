import { Injectable, Logger, Optional } from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { TrackingNormalizer } from './tracking.normalizer';
import {
  META_DESTINATIONS_SETTING_KEY,
  TrackingDestination,
  capturedDestinationRefs,
  resolveMetaDestinations,
} from './destinations';

/**
 * Delivery success policy for a captured event's outbox.
 *
 * The DEFAULT is unchanged from the implicit pre-Step-3 behaviour (`ALL_SENT`): an
 * event is not considered delivered unless every eligible destination took it.
 * What Step 3 fixes is that the policy is now actually RECORDED on the snapshot
 * instead of being re-defaulted at every dispatch (the field existed but was never
 * written). The dispatcher's evaluation also changed so a permanently-failed
 * destination can no longer abort a sibling destination's in-flight retries — see
 * TrackingDispatcherService.advanceOutbox.
 */
export const DEFAULT_SUCCESS_POLICY = 'ALL_SENT';
export const SUCCESS_POLICY_SETTING_KEY = 'tracking_success_policy';

/**
 * GA4 / Google Ads / Microsoft Clarity client settings (Phase 1 parity,
 * M13/M14/P2): each platform is a separate licensed feature
 * (`integration_ga4` / `integration_google_ads` / `integration_clarity`)
 * and the client configures its own ids in Settings (BYO). Browser ids
 * are public; the GA4 API secret is server-only and must never reach a
 * public config response or a config snapshot. GA4 server-side events
 * are a settings toggle inside the GA4 feature, not a separate flag.
 */
export const GA4_ENABLED_KEY = 'tracking_ga4_enabled';
export const GA4_MEASUREMENT_ID_KEY = 'tracking_ga4_measurement_id';
export const GA4_API_SECRET_KEY = 'tracking_ga4_api_secret';
export const GA4_SERVER_EVENTS_KEY = 'tracking_ga4_server_events_enabled';
export const GOOGLE_ADS_ENABLED_KEY = 'tracking_google_ads_enabled';
export const GOOGLE_ADS_CONVERSION_ID_KEY =
  'tracking_google_ads_conversion_id';
export const GOOGLE_ADS_CONVERSION_LABEL_KEY =
  'tracking_google_ads_conversion_label';
export const CLARITY_ENABLED_KEY = 'tracking_clarity_enabled';
export const CLARITY_PROJECT_ID_KEY = 'tracking_clarity_project_id';
/**
 * Consent banner switch: default OFF. When the client turns it on in
 * Tracking settings, the storefront shows a consent banner and blocks
 * every tracking script/beacon until the shopper accepts.
 * Absent/'false' = no banner, tracking as configured.
 */
export const CONSENT_REQUIRED_KEY = 'tracking_consent_required';

/** GA4 measurement ids look like `G-XXXXXXXXXX` (alphanumeric suffix). */
export function isValidGa4MeasurementId(
  value: string | null | undefined,
): boolean {
  return !!value && /^G-[A-Za-z0-9]{4,20}$/.test(value.trim());
}

/** Clarity project ids are short alphanumeric tokens (Settings → Overview). */
export function isValidClarityProjectId(
  value: string | null | undefined,
): boolean {
  return !!value && /^[A-Za-z0-9]{6,20}$/.test(value.trim());
}

/**
 * Google Ads conversion ids are numeric, written `AW-123456789` in the
 * browser (gtag) form. Both forms are accepted in settings/env; the
 * browser form is normalized with the `AW-` prefix, the server form
 * without it.
 */
export function isValidGoogleAdsConversionId(
  value: string | null | undefined,
): boolean {
  return !!value && /^(AW-)?[0-9]{3,15}$/.test(value.trim());
}

export function googleAdsBrowserId(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('AW-') ? trimmed : `AW-${trimmed}`;
}

export function googleAdsServerId(value: string): string {
  return value.trim().replace(/^AW-/, '');
}

/** Public (browser-safe) platform config. Null = hidden/unconfigured. */
export interface PublicTrackingPlatforms {
  ga4: { measurementId: string } | null;
  googleAds: { conversionId: string } | null;
  clarity: { projectId: string } | null;
}

@Injectable()
export class TrackingSettingsService {
  private readonly logger = new Logger(TrackingSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    // LicenseModule is @Global and exports this in the app; optional so
    // unit tests / standalone construction keep working (absent = no
    // licence gate, matching the pre-gating behaviour).
    @Optional() private readonly featureFlags?: FeatureFlagsService,
  ) {}

  /** Licensed-feature gate; absent service (tests) never blocks. */
  private hasFeature(key: string): boolean {
    return !this.featureFlags || this.featureFlags.canUse(key);
  }

  /**
   * Effective GA4 browser config. Settings win; the legacy env pair
   * (`GA_MEASUREMENT_ID`) keeps working only while the client has not
   * made an explicit choice (`tracking_ga4_enabled` absent). An explicit
   * 'false' disables GA4 even when env is set. Returns null when the
   * `integration_ga4` feature is not licensed, disabled, or
   * unconfigured — the storefront then loads no gtag for GA4 (never
   * fake-connected).
   */
  async getGa4BrowserConfig(): Promise<{ measurementId: string } | null> {
    if (!this.hasFeature('integration_ga4')) return null;
    const [enabled, measurementId] = await Promise.all([
      this.get(GA4_ENABLED_KEY, null),
      this.get(GA4_MEASUREMENT_ID_KEY, null),
    ]);
    if (enabled === 'true' && isValidGa4MeasurementId(measurementId)) {
      return { measurementId: measurementId!.trim() };
    }
    if (enabled === null) {
      const envId = this.config.get<string>('GA_MEASUREMENT_ID');
      if (isValidGa4MeasurementId(envId))
        return { measurementId: envId!.trim() };
    }
    return null;
  }

  /**
   * GA4 server-side (Measurement Protocol) state: the settings toggle
   * plus credentials. Grandfathering: a legacy env-only install (no
   * `tracking_ga4_enabled` choice and no toggle choice) keeps the
   * server dispatch it has today; once the client configures GA4 in
   * Settings, the toggle governs and defaults OFF.
   */
  async getGa4ServerConfig(): Promise<{
    enabled: boolean;
    measurementId?: string;
    apiSecret?: string;
  }> {
    const [browser, toggle, secretSetting, measurementSetting, ga4Enabled] =
      await Promise.all([
        this.getGa4BrowserConfig(),
        this.get(GA4_SERVER_EVENTS_KEY, null),
        this.get(GA4_API_SECRET_KEY, null),
        this.get(GA4_MEASUREMENT_ID_KEY, null),
        this.get(GA4_ENABLED_KEY, null),
      ]);
    const apiSecret =
      secretSetting?.trim() ||
      this.config.get<string>('GA_API_SECRET') ||
      undefined;
    // Credential resolution is deliberately independent of the enabled /
    // licence state: an event captured while GA4 server events were on
    // must still deliver if the client disables GA4 before dispatch
    // (disabling is forward-looking, same rule as Meta destinations).
    // `enabled` alone governs whether NEW captures join the work set.
    const measurementId =
      browser?.measurementId ??
      (isValidGa4MeasurementId(measurementSetting)
        ? measurementSetting!.trim()
        : isValidGa4MeasurementId(this.config.get<string>('GA_MEASUREMENT_ID'))
          ? this.config.get<string>('GA_MEASUREMENT_ID')!.trim()
          : undefined);
    const optedIn =
      toggle === 'true' || (toggle === null && ga4Enabled === null);
    return {
      enabled: !!browser && optedIn && !!apiSecret,
      measurementId,
      apiSecret,
    };
  }

  /**
   * Effective Google Ads config. Settings win; legacy env
   * (`GA_ADS_CONVERSION_ID` / `GA_ADS_CONVERSION_LABEL`) keeps working
   * only while the client has not made an explicit choice
   * (`tracking_google_ads_enabled` absent). Null when the
   * `integration_google_ads` feature is not licensed, disabled, or
   * unconfigured. `conversionId` is the browser (`AW-…`) form;
   * `serverConversionId` is the numeric form the offline-conversion
   * endpoint takes.
   */
  async getGoogleAdsConfig(): Promise<{
    conversionId: string;
    serverConversionId: string;
    conversionLabel: string;
  } | null> {
    if (!this.hasFeature('integration_google_ads')) return null;
    const [enabled, conversionId, conversionLabel] = await Promise.all([
      this.get(GOOGLE_ADS_ENABLED_KEY, null),
      this.get(GOOGLE_ADS_CONVERSION_ID_KEY, null),
      this.get(GOOGLE_ADS_CONVERSION_LABEL_KEY, null),
    ]);
    if (enabled === 'true' && isValidGoogleAdsConversionId(conversionId)) {
      return {
        conversionId: googleAdsBrowserId(conversionId!),
        serverConversionId: googleAdsServerId(conversionId!),
        conversionLabel: conversionLabel?.trim() || '',
      };
    }
    if (enabled === null) {
      const envId = this.config.get<string>('GA_ADS_CONVERSION_ID');
      if (isValidGoogleAdsConversionId(envId)) {
        return {
          conversionId: googleAdsBrowserId(envId!),
          serverConversionId: googleAdsServerId(envId!),
          conversionLabel:
            this.config.get<string>('GA_ADS_CONVERSION_LABEL')?.trim() || '',
        };
      }
    }
    return null;
  }

  /**
   * Effective Microsoft Clarity config: licensed
   * (`integration_clarity`) + enabled + a valid project id, otherwise
   * null (script never loads). Clarity is browser-only; there is no
   * server event path.
   */
  async getClarityConfig(): Promise<{ projectId: string } | null> {
    if (!this.hasFeature('integration_clarity')) return null;
    const [enabled, projectId] = await Promise.all([
      this.get(CLARITY_ENABLED_KEY, null),
      this.get(CLARITY_PROJECT_ID_KEY, null),
    ]);
    if (enabled === 'true' && isValidClarityProjectId(projectId)) {
      return { projectId: projectId!.trim() };
    }
    return null;
  }

  /** Browser-safe platform config for the public /tracking/config endpoint. */
  async getPublicPlatforms(): Promise<PublicTrackingPlatforms> {
    const [ga4, googleAds, clarity] = await Promise.all([
      this.getGa4BrowserConfig(),
      this.getGoogleAdsConfig(),
      this.getClarityConfig(),
    ]);
    return {
      ga4,
      googleAds: googleAds ? { conversionId: googleAds.conversionId } : null,
      clarity,
    };
  }

  /** Read a system setting, falling back to an env var when the setting is absent or unreadable. */
  async get(systemKey: string, envKey: string | null): Promise<string | null> {
    try {
      const setting = await this.prisma.systemSetting.findUnique({
        where: { key: systemKey },
      });
      if (setting?.value) return setting.value;
    } catch (err) {
      this.logger.warn(`Failed to read setting ${systemKey}: ${err}`);
    }
    if (envKey) return this.config.get(envKey) || null;
    return null;
  }

  async isEnabled(enabledKey: string): Promise<boolean> {
    return (await this.get(enabledKey, null)) === 'true';
  }

  /**
   * Read a boolean setting that defaults to `defaultValue` when absent (unlike
   * isEnabled, which treats an absent key as false). Used for safety guards that
   * are ON by default but can be disabled per server with an explicit 'false'
   * (e.g. the 7-day event-age guard). An env fallback, when provided, is read
   * only when the setting is absent (matching get()).
   */
  async isEnabledOrDefault(
    key: string,
    defaultValue: boolean,
    envKey?: string,
  ): Promise<boolean> {
    const raw = await this.get(key, envKey ?? null);
    return raw === null ? defaultValue : raw === 'true';
  }

  /**
   * test_event_code is honored only when the provider's explicit test-mode flag is set,
   * so a leftover value can never leak into production traffic (design v2 §4.11, fixes D10).
   */
  async getTestEventCode(provider: string): Promise<string | null> {
    const testMode = await this.get(`tracking_${provider}_test_mode`, null);
    if (testMode !== 'true') return null;
    return this.get(`tracking_${provider}_test_code`, null);
  }

  /**
   * Resolve the effective Meta destination list: the configured array when present,
   * otherwise the legacy single-pixel synthesis (Step 3 backward compatibility).
   *
   * This is the ONE place the fallback rule lives — the dispatcher (`buildCfg`) and
   * the public storefront config mapper both call it, so the browser can never
   * initialize a pixel the server does not deliver to.
   *
   * The returned objects contain the SECRET access token. Never serialize the
   * result into an API response, a config snapshot, or a log; project it through
   * `publicMetaDestinations()` for anything browser-facing.
   */
  async getMetaDestinations(): Promise<TrackingDestination[]> {
    const [raw, legacyPixelId, legacyAccessToken] = await Promise.all([
      this.get(META_DESTINATIONS_SETTING_KEY, null),
      this.get('tracking_meta_pixel_id', 'META_PIXEL_ID'),
      this.get('tracking_meta_access_token', 'META_ACCESS_TOKEN'),
    ]);
    return resolveMetaDestinations(raw, legacyPixelId, legacyAccessToken);
  }

  /**
   * Delivery success policy for new captures. Persisted (not re-defaulted at
   * dispatch time) so a policy change is auditable and a replay reproduces the
   * policy the event was captured under.
   */
  async getSuccessPolicy(): Promise<string> {
    return (
      (await this.get(SUCCESS_POLICY_SETTING_KEY, null)) ?? DEFAULT_SUCCESS_POLICY
    );
  }

  /**
   * Capture-time snapshot of the tracking configuration. Stored on the outbox
   * row (`TrackingOutbox.configSnapshot`) so a later relay/dispatch (or replay)
   * can reproduce the providers + destinations + policy the business event was
   * captured under.
   *
   * CAPTURE-TIME SEMANTICS (Step 3): `destinations` is the set of destinations
   * eligible at the moment of capture. A destination disabled afterwards still
   * receives this event (disabling is forward-looking); a destination added
   * afterwards never does (no historical backfill). This mirrors the pre-existing
   * `enabledProviders`-at-capture behaviour.
   *
   * SECURITY: the snapshot is copied verbatim into the durable replay archive, so
   * it must never carry an access token. `capturedDestinationRefs()` emits only
   * destinationId + pixelId + mode.
   *
   * The dispatcher still re-checks provider capability (`supports()`) at dispatch
   * time — this is an audit/replay record, not a lock.
   */
  async buildConfigSnapshot(): Promise<Record<string, unknown>> {
    const keys = [
      'tracking_meta_enabled',
      'tracking_tiktok_enabled',
      'tracking_meta_purchase_mode',
      'tracking_meta_validated_status',
      'tracking_tiktok_purchase_mode',
      'tracking_tiktok_validated_status',
      'currency',
    ];
    const [values, metaDestinations, successPolicy, ga4Server, googleAds] =
      await Promise.all([
        Promise.all(keys.map((key) => this.get(key, null))),
        this.getMetaDestinations(),
        this.getSuccessPolicy(),
        this.getGa4ServerConfig(),
        this.getGoogleAdsConfig(),
      ]);
    const map = Object.fromEntries(keys.map((key, i) => [key, values[i]]));

    const metaPurchaseMode = map['tracking_meta_purchase_mode'] || 'instant';
    const metaDestinationsAtCapture = capturedDestinationRefs(
      metaDestinations,
      metaPurchaseMode,
    );

    // A provider with no eligible destination is not an enabled provider — the
    // work set must not contain a provider that has nowhere to deliver. This
    // preserves the old behaviour for a legacy install (which always resolves to
    // exactly one destination when a pixel id is set).
    // Every platform requires its licensed feature: a configured-but-
    // unlicensed platform never joins the capture work set. Meta/TikTok
    // legacy licences keep working via defaultOpen grandfathering
    // (2026-12-18 audit — they were previously ungated for everyone).
    const enabledProviders: string[] = [];
    if (
      this.hasFeature('integration_meta') &&
      map['tracking_meta_enabled'] === 'true' &&
      metaDestinationsAtCapture.length > 0
    )
      enabledProviders.push('meta');
    if (this.hasFeature('integration_tiktok') && map['tracking_tiktok_enabled'] === 'true')
      enabledProviders.push('tiktok');
    if (ga4Server.enabled) enabledProviders.push('ga4');
    if (googleAds) enabledProviders.push('google_ads');

    return {
      enabledProviders,
      // Capture-time destination eligibility (token-free). The dispatcher
      // materializes exactly these dispatch rows — never a destination that was
      // added later.
      destinations: metaDestinationsAtCapture,
      successPolicy,
      normalizerVersion: new TrackingNormalizer().version,
      capturedAt: new Date().toISOString(),
      // Single source of truth for currency: the storefront public config and
      // every server-side Purchase capture read the same `currency` setting.
      currency: map['currency'] || 'BDT',
      purchaseModes: {
        meta: metaPurchaseMode,
        tiktok: map['tracking_tiktok_purchase_mode'] || 'instant',
      },
      validatedStatuses: {
        meta: map['tracking_meta_validated_status'] || '',
        tiktok: map['tracking_tiktok_validated_status'] || '',
      },
      // Capture-time GA4 server-events opt-in (no credentials): the
      // dispatcher uses it to allow server Purchase/Refund dispatch with
      // transaction_id dedup against the browser gtag event.
      ga4ServerEvents: ga4Server.enabled,
    };
  }
}
