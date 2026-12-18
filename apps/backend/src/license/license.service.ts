import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { LicenseActivationService } from './license-activation.service';
import { CacheService } from '../cache/cache.service';
import { CachePurgeService } from '../cache-purge/cache-purge.service';
import {
  issueLocalDemoEntitlement,
  verifyLocalDemoEntitlement,
} from './demo-entitlement';

const ERROR_MESSAGES: Record<string, string> = {
  not_found: 'License key not found in system. Please verify your license key.',
  domain_mismatch:
    'Domain mismatch. This license is not valid for this domain.',
  expired: 'License has expired. Please renew your license to continue.',
  trial_expired:
    'Your 30-day trial has ended. Please activate a license to continue.',
  grace_expired:
    'License grace period has ended. Please reconnect to StackMate or renew your license.',
  revoked: 'License has been revoked. Please contact your service provider.',
  suspended: 'License is suspended. Please contact your service provider.',
  invalid_api_key: 'Invalid API key. The StackMate server rejected the request.',
  unauthorized: 'Authorization failed. Please check your API key.',
  unreachable:
    'Cannot reach StackMate server. Check STACKMATE_API_URL, server status, and network.',
  engine_unavailable:
    'License engine failed to load. Please restart the application.',
  not_verified:
    'License not yet verified. Please wait for initialization to complete.',
  validation_failed:
    'License validation failed. Please contact support with your license key.',
  invalid_token: 'Invalid license token. Please reactivate your license.',
  stackmate_unreachable:
    'Cannot reach StackMate server. Check STACKMATE_API_URL, server status, and network.',
  // Legacy code emitted by older builds; kept so stored rows still render.
  keymate_unreachable:
    'Cannot reach StackMate server. Check STACKMATE_API_URL, server status, and network.',
  activation_limit_reached:
    'License activation limit reached. Deactivate the old installation in StackMate, then sync again.',
  installation_not_active:
    'This installation is not active for the license. Please reactivate.',
  offline_cache:
    'StackMate unreachable — using cached license in read-only grace mode.',
};

/**
 * Verification codes that describe the licence itself rather than the state of
 * the connection to StackMate. Only these may persist `status: 'invalid'` on
 * the activation row. Transient codes (unreachable, offline_cache,
 * not_verified, engine_unavailable) instead fall back to the cached licence
 * inside its 7-day grace window, then lock — they never brick the row, so a
 * later sync/restart/periodic revalidation recovers without re-entering the
 * key.
 */
const TERMINAL_CODES = new Set([
  'expired',
  'domain_mismatch',
  'unauthorized',
  'invalid_api_key',
  'validation_failed',
  'invalid_token',
  'not_found',
  'revoked',
  'suspended',
  'cancelled',
  'canceled',
]);

const TRANSIENT_CODES = new Set([
  'unreachable',
  'offline_cache',
  'not_verified',
  'engine_unavailable',
  'stackmate_unreachable',
  'keymate_unreachable',
  'network_error',
  'timeout',
]);

export const TRIAL_SETTING_KEY = 'license_trial_started_at';
export const INSTALLATION_SETTING_KEY = 'license_installation_id';
export const TRIAL_DAYS = 30;
export const GRACE_DAYS = 7;
export const DEMO_URL = 'demo://local';
const DEFAULT_REVALIDATE_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Normalise a hostname for licence verification: lowercase and port-stripped.
 * Handles IPv6 literals (`[::1]:4000`) by leaving the bracketed form intact.
 */
export function normalizeDomain(host?: string | null): string | undefined {
  if (!host) return undefined;
  let h = host.trim().toLowerCase();
  const ipv6 = h.startsWith('[');
  if (ipv6) {
    const close = h.indexOf(']');
    return close >= 0 ? h.slice(0, close + 1) : h;
  }
  const portIdx = h.lastIndexOf(':');
  if (portIdx > 0) h = h.slice(0, portIdx);
  return h || undefined;
}

function friendlyError(code?: string, fallback?: string): string {
  if (!code) return fallback || 'An unknown error occurred.';
  return ERROR_MESSAGES[code] || `License error: ${code}`;
}

function parseDate(value: any): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function planName(plan: any): string {
  if (!plan) return 'custom';
  if (typeof plan === 'string') return plan;
  return plan.name || plan.id || 'custom';
}

/**
 * Delay until the next periodic revalidation. StackMate may send
 * nextValidationAfter as an ISO timestamp, epoch (s or ms) or a duration in
 * seconds; anything unusable falls back to 6 hours. Clamped so a bad value
 * can neither hot-loop nor defer revalidation for days.
 */
export function nextValidationDelayMs(
  nextValidationAfter: any,
  now = Date.now(),
): number {
  let delay: number | null = null;
  if (typeof nextValidationAfter === 'number' && nextValidationAfter > 0) {
    if (nextValidationAfter > 1e12) delay = nextValidationAfter - now;
    else if (nextValidationAfter > 1e9) delay = nextValidationAfter * 1000 - now;
    else delay = nextValidationAfter * 1000;
  } else if (typeof nextValidationAfter === 'string' && nextValidationAfter) {
    const asNumber = Number(nextValidationAfter);
    if (!Number.isNaN(asNumber) && asNumber > 0) {
      return nextValidationDelayMs(asNumber, now);
    }
    const asDate = parseDate(nextValidationAfter);
    if (asDate) delay = asDate.getTime() - now;
  }
  if (delay === null || Number.isNaN(delay)) return DEFAULT_REVALIDATE_MS;
  return Math.min(Math.max(delay, 60_000), DAY_MS);
}

/**
 * Offline grace deadline for a cached licence: an explicit server
 * graceUntil wins; otherwise 7 days from the earlier of last check-in and
 * expiry (so a long outage locks even before expiry, and an expired licence
 * locks 7 days after expiry even if it checked in recently).
 */
export function computeGraceUntil(
  activation: any,
  storedInfo: any,
): Date | null {
  const explicit = parseDate(storedInfo?.graceUntil ?? storedInfo?.grace_until);
  if (explicit) return explicit;
  const candidates: number[] = [];
  const lastCheckIn = parseDate(
    activation?.lastCheckIn ?? storedInfo?.lastCheckIn,
  );
  if (lastCheckIn) candidates.push(lastCheckIn.getTime() + GRACE_DAYS * DAY_MS);
  const expiry = parseDate(storedInfo?.expiry ?? activation?.expiresAt);
  if (expiry) candidates.push(expiry.getTime() + GRACE_DAYS * DAY_MS);
  if (candidates.length === 0) {
    const activatedAt = parseDate(activation?.activatedAt);
    if (activatedAt) candidates.push(activatedAt.getTime() + GRACE_DAYS * DAY_MS);
  }
  return candidates.length ? new Date(Math.min(...candidates)) : null;
}

@Injectable()
export class LicenseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LicenseService.name);
  private revalidateTimer: NodeJS.Timeout | null = null;
  private installationId: string | null = null;

  constructor(
    private prisma: PrismaService,
    private featureFlags: FeatureFlagsService,
    private config: ConfigService,
    private licenseActivation: LicenseActivationService,
    // Optional so unit-test doubles / partial module graphs keep working;
    // in the real app both are global/module-provided.
    @Optional() @Inject(CacheService) private cache?: CacheService,
    @Optional()
    @Inject(CachePurgeService)
    private cachePurge?: CachePurgeService,
  ) {}

  /**
   * A licence change (activate / sync / demo preset / periodic
   * revalidation) changes which storefront surfaces exist — wishlist,
   * gateways, tracking pixels, … The storefront caches its config +
   * /license/status under the Next `config` tag (SWR), so without this
   * a restored feature stayed locked on the storefront until a manual
   * "Purge all cache" (observed live: 119/119 in admin, /wishlist
   * still "not available on your current plan"). Best-effort and
   * fire-and-forget: freshness plumbing must never fail a licence
   * operation, and the storefront provider also re-checks
   * /license/status on mount as a second self-heal.
   */
  private invalidateStorefrontLicenseCache(): void {
    void (async () => {
      try {
        await this.cache?.delete?.('storefront:config');
      } catch (err: any) {
        this.logger.warn(
          '[License] storefront config cache delete failed:',
          err?.message || err,
        );
      }
      try {
        const result = await this.cachePurge?.revalidateStorefront(
          undefined,
          ['config'],
        );
        if (result && result.status !== 'purged') {
          this.logger.warn(
            `[License] storefront config revalidation ${result.status}: ${result.detail}`,
          );
        }
      } catch (err: any) {
        this.logger.warn(
          '[License] storefront config revalidation failed:',
          err?.message || err,
        );
      }
    })();
  }

  // ── Configuration ────────────────────────────────────────────────────────

  private env(key: string): string | undefined {
    const fromConfig = this.config?.get?.<string>(key);
    const value = fromConfig ?? process.env[key];
    return value === '' ? undefined : value;
  }

  stackmateUrl(): string {
    return (
      this.env('STACKMATE_API_URL') ||
      // Legacy fallback so existing deployments keep working until their
      // env is renamed.
      this.env('KEYMATE_API_URL') ||
      'https://sm.commercians.com/api/v1'
    );
  }

  productCode(): string {
    return this.env('STACKMATE_PRODUCT_CODE') || 'ecomate';
  }

  private dashboardUrl(): string {
    const url = this.stackmateUrl();
    const stripped = url
      .replace(/\/(api\/)?v\d+\/saas\/?$/, '')
      .replace(/\/(api\/)?v\d+\/?$/, '')
      .replace(/\/api\/?$/, '');
    return stripped || url;
  }

  // ── Boot + periodic revalidation ─────────────────────────────────────────

  async onModuleInit() {
    await this.validateOnBoot();
  }

  onModuleDestroy() {
    if (this.revalidateTimer) clearTimeout(this.revalidateTimer);
    this.revalidateTimer = null;
  }

  /**
   * Boot validation, also re-run by the periodic timer. Licence state is
   * decided here (and in activate/sync/demo-provision) — never per request.
   */
  /**
   * Stable installation identity, persisted in SystemSetting (same pattern
   * as the trial clock). The engine's fallback machine-id file lives on
   * ephemeral container storage, so every redeploy minted a new
   * installation_id; re-activating then consumed a new StackMate seat and
   * failed ACTIVATION_LIMIT_REACHED at limit 1. Backend and worker share
   * this row, so both present the same installation. Env override wins.
   */
  private async ensureInstallationId(): Promise<void> {
    const fromEnv = this.env('LICENSE_INSTALLATION_ID');
    if (fromEnv) {
      this.installationId = fromEnv;
      this.featureFlags.setInstallationId(fromEnv);
      return;
    }
    if (this.installationId) {
      this.featureFlags.setInstallationId(this.installationId);
      return;
    }
    try {
      const row = await this.prisma.systemSetting?.findUnique({
        where: { key: INSTALLATION_SETTING_KEY },
      });
      let id = row?.value?.trim() || null;
      if (!id && !(await this.prisma.isRestoreWriteBlocked())) {
        const minted = randomUUID();
        await this.prisma.systemSetting?.upsert({
          where: { key: INSTALLATION_SETTING_KEY },
          create: { key: INSTALLATION_SETTING_KEY, value: minted },
          update: {},
        });
        // Re-read: a concurrent backend/worker may have won the insert;
        // adopt the stored winner so every process shares one seat.
        const stored = await this.prisma.systemSetting?.findUnique({
          where: { key: INSTALLATION_SETTING_KEY },
        });
        id = stored?.value?.trim() || minted;
      }
      if (id) {
        this.installationId = id;
        this.featureFlags.setInstallationId(id);
      }
    } catch (err: any) {
      this.logger.warn(
        '[License] Could not load/persist installation id:',
        err?.message || err,
      );
    }
  }

  /**
   * Revalidate a stored licence: validate-only against StackMate (latest
   * entitlement snapshot, no seat consumption). Only when StackMate says
   * this installation is not active (seat deactivated / never activated
   * under the persisted id) fall back to one activate, which reclaims the
   * same installation's seat idempotently.
   */
  private async revalidateStoredLicense(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<void> {
    await this.ensureInstallationId();
    await this.featureFlags.revalidateWithEngine(licenseKey, domain, apiKey);
    const lic = this.featureFlags.getLicense();
    if (!lic?.valid && lic?.code === 'installation_not_active') {
      this.logger.warn(
        '[License] Installation not active on StackMate — reactivating same installation',
      );
      await this.featureFlags.initializeWithEngine(licenseKey, domain, apiKey);
    }
  }

  async validateOnBoot(): Promise<void> {
    if (await this.prisma.isRestoreWriteBlocked()) {
      this.logger.warn(
        '[License] Initialization deferred while a database restore is active',
      );
      this.scheduleRevalidation(60_000);
      return;
    }

    try {
      const activation = await this.licenseActivation.find();
      if (!activation) {
        await this.ensureTrial();
        return;
      }

      let creds;
      try {
        creds = await this.licenseActivation.getDecryptedCredentials();
      } catch {
        this.logger.warn(
          '[License] Failed to decrypt stored credentials — encryption key may have changed',
        );
        this.featureFlags.setLicenseInfo(
          { valid: false, code: 'decryption_failed' },
          { state: 'locked' },
        );
        if (
          process.env.SKIP_LICENSE_CHECK !== 'true' &&
          !(await this.prisma.isRestoreWriteBlocked())
        ) {
          await this.licenseActivation.deactivate('decryption_failed');
        }
        this.scheduleRevalidation(DEFAULT_REVALIDATE_MS);
        return;
      }
      if (!creds) {
        await this.ensureTrial();
        return;
      }

      if (this.isDemoActivation(activation, creds)) {
        await this.validateDemoActivation(activation, creds);
        return;
      }

      const { licenseKey, domain, apiKey } = creds;
      await this.revalidateStoredLicense(
        licenseKey,
        domain ?? undefined,
        apiKey ?? undefined,
      );
      const lic = this.featureFlags.getLicense();
      await this.applyVerificationResult(lic, activation, creds, {
        persist: true,
      });
      this.invalidateStorefrontLicenseCache();
    } catch (err: any) {
      const msg = err?.message?.toLowerCase() || '';
      if (
        msg.includes('fetch') ||
        msg.includes('econnrefused') ||
        msg.includes('network')
      ) {
        this.logger.warn(
          '[License] StackMate server unreachable — cached licence grace applies if available',
        );
        const activation = await this.licenseActivation
          .find()
          .catch(() => null);
        if (activation) {
          const applied = this.applyCachedGrace(activation, activation.licenseInfo);
          if (!applied) this.lock('unreachable');
        }
      } else if (msg.includes('decrypt')) {
        this.logger.warn('[License] Failed to decrypt stored credentials');
        this.lock('decryption_failed');
      } else {
        this.logger.warn(
          '[License] Failed to validate license:',
          err?.message || err,
        );
      }
      this.scheduleRevalidation(DEFAULT_REVALIDATE_MS);
    }
  }

  private scheduleRevalidation(delayMs: number) {
    if (this.revalidateTimer) clearTimeout(this.revalidateTimer);
    const delay = Math.min(Math.max(delayMs, 1_000), DAY_MS);
    this.revalidateTimer = setTimeout(() => {
      void this.validateOnBoot();
    }, delay);
    // Never keep the process alive just to revalidate.
    this.revalidateTimer.unref?.();
  }

  private scheduleFromLicense(lic: any, capAt?: Date | null) {
    let delay = nextValidationDelayMs(lic?.nextValidationAfter);
    if (capAt) {
      delay = Math.min(delay, Math.max(capAt.getTime() - Date.now(), 1_000));
    }
    this.scheduleRevalidation(delay);
  }

  private lock(code: string, extra: Record<string, any> = {}) {
    this.featureFlags.setLicenseInfo(
      { valid: false, code, ...extra },
      { state: 'locked', readOnly: false, graceUntil: null },
    );
  }

  /**
   * Apply a StackMate verify() result to runtime state. Returns true when
   * the licence is usable (active / trial / demo / grace).
   */
  private async applyVerificationResult(
    lic: any,
    activation: any,
    creds: any,
    opts: { persist: boolean },
  ): Promise<boolean> {
    const now = Date.now();
    const expiry = parseDate(lic?.expiry);
    const graceUntil = parseDate(lic?.graceUntil);
    const status = String(lic?.licenseStatus || '').toLowerCase();

    if (lic?.valid) {
      const enriched = {
        ...lic,
        demo: lic.demo === true && status === 'demo',
        lastCheckIn: lic.lastCheckIn || new Date(now).toISOString(),
      };
      const inGrace =
        lic.inGracePeriod === true ||
        ['grace', 'grace_period', 'past_due', 'read_only', 'readonly'].includes(
          status,
        ) ||
        (expiry !== null && expiry.getTime() <= now && graceUntil !== null && graceUntil.getTime() > now);

      if (['expired', 'revoked', 'suspended', 'cancelled', 'canceled'].includes(status)) {
        this.lock(status === 'expired' ? 'expired' : status);
        if (opts.persist && !(await this.prisma.isRestoreWriteBlocked())) {
          await this.licenseActivation.deactivate(status);
        }
        this.scheduleFromLicense(lic);
        return false;
      }
      if (expiry && expiry.getTime() <= now && !inGrace) {
        this.lock('expired');
        if (opts.persist && !(await this.prisma.isRestoreWriteBlocked())) {
          await this.licenseActivation.deactivate('expired');
        }
        this.scheduleFromLicense(lic);
        return false;
      }

      if (inGrace) {
        const until = graceUntil ?? new Date(now + GRACE_DAYS * DAY_MS);
        this.featureFlags.setLicenseInfo(
          { ...enriched, graceUntil: until.toISOString() },
          { state: 'grace', readOnly: true, graceUntil: until.toISOString() },
        );
        this.logger.warn(
          `[License] In grace period until ${until.toISOString()} — admin read-only`,
        );
        this.scheduleFromLicense(lic, until);
      } else if (status === 'trial') {
        this.featureFlags.setLicenseInfo(enriched, {
          state: 'trial',
          trialEndsAt: expiry?.toISOString() ?? null,
        });
        this.scheduleFromLicense(lic, expiry);
      } else if (status === 'demo') {
        this.featureFlags.setLicenseInfo(
          { ...enriched, demo: true },
          { state: 'demo', demo: true },
        );
        this.scheduleFromLicense(lic, expiry);
      } else {
        this.featureFlags.setLicenseInfo(enriched, {
          state: 'active',
          readOnly: false,
          graceUntil: null,
          trialEndsAt: null,
        });
        this.logger.log(
          `[License] Validated — plan: ${planName(lic.plan)}`,
        );
        this.scheduleFromLicense(lic);
      }

      if (opts.persist && !(await this.prisma.isRestoreWriteBlocked())) {
        if (activation?.status === 'active') {
          await this.licenseActivation.updateLicenseInfo(enriched);
        } else if (activation) {
          // A previously invalid row re-verified (transient outage over, or
          // renewed on StackMate): reactivate without manual re-submit.
          this.logger.log(
            '[License] Previously invalid license re-validated — reactivating',
          );
          await this.licenseActivation.activate({
            licenseKey: creds.licenseKey,
            keymateUrl: creds.keymateUrl || this.stackmateUrl(),
            domain: creds.domain ?? undefined,
            apiKey: creds.apiKey,
            licenseInfo: enriched,
          });
        }
      }
      return true;
    }

    const code = lic?.code || 'validation_failed';
    if (TERMINAL_CODES.has(code)) {
      this.logger.warn(`[License] ${friendlyError(code)}`);
      this.lock(code);
      if (
        opts.persist &&
        process.env.SKIP_LICENSE_CHECK !== 'true' &&
        !(await this.prisma.isRestoreWriteBlocked())
      ) {
        await this.licenseActivation.deactivate(code);
      }
      // Keep revalidating: a renewal on StackMate recovers automatically.
      this.scheduleFromLicense(lic);
      return false;
    }

    // Transient failure: cached licence inside its grace window keeps the
    // admin readable (read-only); past grace the admin locks. Either way
    // the stored row is left untouched so recovery needs no re-entry.
    const applied = activation
      ? this.applyCachedGrace(activation, activation.licenseInfo ?? creds?.licenseInfo)
      : false;
    if (!applied) {
      this.logger.warn(
        `[License] Transient verification failure (${code}) and no cached licence within grace — admin locked until StackMate is reachable`,
      );
      this.lock(code === 'engine_unavailable' ? code : 'unreachable');
      this.scheduleFromLicense(lic);
    }
    return applied;
  }

  /**
   * Use the stored licenseInfo while inside the 7-day grace window.
   * Returns false when there is no usable cache or grace has ended.
   */
  private applyCachedGrace(activation: any, storedInfo: any): boolean {
    if (!storedInfo || storedInfo.valid === false) return false;
    if (!Array.isArray(storedInfo.features) || storedInfo.features.length === 0) {
      return false;
    }
    const graceUntil = computeGraceUntil(activation, storedInfo);
    if (!graceUntil || graceUntil.getTime() <= Date.now()) return false;
    this.featureFlags.setLicenseInfo(
      {
        ...storedInfo,
        valid: true,
        code: 'offline_cache',
        graceUntil: graceUntil.toISOString(),
      },
      { state: 'grace', readOnly: true, graceUntil: graceUntil.toISOString() },
    );
    this.logger.warn(
      `[License] StackMate unreachable — cached licence in read-only grace until ${graceUntil.toISOString()}`,
    );
    this.scheduleRevalidation(
      Math.min(
        DEFAULT_REVALIDATE_MS,
        Math.max(graceUntil.getTime() - Date.now(), 1_000),
      ),
    );
    return true;
  }

  // ── Trial ────────────────────────────────────────────────────────────────

  /**
   * Fresh install (no activation row): 30-day all-open trial, recorded once
   * in SystemSetting so restarts/redeploys cannot restart the clock. Only
   * when LICENSE_TRIAL_ENABLED is not 'false'. Expired trial locks.
   */
  private async ensureTrial(): Promise<void> {
    if (this.env('LICENSE_TRIAL_ENABLED') === 'false') {
      this.featureFlags.setRuntimeStatus({
        state: 'uninitialized',
        readOnly: false,
        trialEndsAt: null,
      });
      this.logger.warn(
        '[License] No active license and trial disabled — activation required',
      );
      return;
    }

    let startedAt: Date | null = null;
    try {
      const row = await this.prisma.systemSetting?.findUnique({
        where: { key: TRIAL_SETTING_KEY },
      });
      if (row?.value) {
        startedAt = parseDate(row.value);
        if (!startedAt) {
          // Corrupt value must not mint a fresh trial.
          this.lock('trial_expired');
          return;
        }
      } else {
        startedAt = new Date();
        if (!(await this.prisma.isRestoreWriteBlocked())) {
          await this.prisma.systemSetting?.upsert({
            where: { key: TRIAL_SETTING_KEY },
            create: { key: TRIAL_SETTING_KEY, value: startedAt.toISOString() },
            update: {},
          });
        }
      }
    } catch (err: any) {
      this.logger.warn(
        '[License] Could not read/record trial start:',
        err?.message || err,
      );
      this.scheduleRevalidation(60_000);
      return;
    }

    const trialEndsAt = new Date(startedAt.getTime() + TRIAL_DAYS * DAY_MS);
    if (trialEndsAt.getTime() <= Date.now()) {
      this.logger.warn('[License] Trial expired — admin locked');
      this.featureFlags.setLicenseInfo(
        { valid: false, code: 'trial_expired', licenseStatus: 'trial' },
        { state: 'locked', readOnly: false, trialEndsAt: trialEndsAt.toISOString() },
      );
      return;
    }

    this.featureFlags.setLicenseInfo(
      {
        valid: true,
        features: ['*'],
        licenseStatus: 'trial',
        expiry: trialEndsAt.toISOString(),
        plan: { id: 'trial', name: 'Trial', planType: 'trial', price: 0 },
      },
      {
        state: 'trial',
        readOnly: false,
        trialEndsAt: trialEndsAt.toISOString(),
        graceUntil: null,
        demo: false,
      },
    );
    this.logger.log(
      `[License] Trial active until ${trialEndsAt.toISOString()}`,
    );
    this.scheduleRevalidation(
      Math.min(
        DEFAULT_REVALIDATE_MS,
        Math.max(trialEndsAt.getTime() - Date.now(), 1_000),
      ),
    );
  }

  // ── Demo provisioning ────────────────────────────────────────────────────

  private isDemoActivation(activation: any, creds?: any): boolean {
    // keymateUrl is authoritative: demoProvision stores DEMO_URL, real
    // StackMate activation stores the StackMate URL. A leaked
    // licenseInfo.demo flag on a real row must NOT localise boot/sync —
    // that made Sync re-verify a local demo token, never call StackMate
    // validate (last-seen stayed old), and kept the All preset offered
    // over a real licence. Only legacy rows with no URL fall back to
    // the demo flag.
    const url = activation?.keymateUrl ?? creds?.keymateUrl;
    if (url) return url === DEMO_URL;
    return (
      activation?.licenseInfo?.demo === true ||
      creds?.licenseInfo?.demo === true
    );
  }

  /**
   * Boot/sync path for a stored demo licence: re-verify the entitlement
   * token from licenseInfo against its stored public JWK — no network.
   */
  private async validateDemoActivation(
    activation: any,
    creds: any,
  ): Promise<boolean> {
    const stored = activation?.licenseInfo ?? creds?.licenseInfo ?? {};
    const token: string | undefined =
      stored.entitlementToken || stored.token || creds?.licenseKey;
    const publicJwk = stored.publicJwk;

    let info: any = null;
    if (token) {
      info = await this.featureFlags
        .setEntitlementToken(
          token,
          publicJwk,
          normalizeDomain(activation?.domain ?? creds?.domain),
        )
        .catch(() => null);
      if (!info?.valid) {
        info = verifyLocalDemoEntitlement(token, publicJwk) ?? info;
      }
    }
    if (!info && Array.isArray(stored.features)) {
      // Engine cannot verify (export absent / token format unknown): fall
      // back to the stored snapshot, still bound by its expiry. Demo mode
      // only — a real licence never takes this path.
      const expiry = parseDate(stored.expiry);
      if (!expiry || expiry.getTime() > Date.now()) {
        this.logger.warn(
          '[License] Demo token could not be re-verified — using stored demo snapshot until expiry',
        );
        info = { ...stored, valid: true };
      }
    }

    const expiry = parseDate(info?.expiry ?? stored.expiry);
    const domains: string[] = info?.domains ?? stored.domains ?? [];
    const domain = normalizeDomain(activation?.domain ?? creds?.domain);
    const domainOk =
      domains.length === 0 ||
      !domain ||
      domains.some((d) => {
        const nd = normalizeDomain(d);
        return nd === domain || (nd?.startsWith('*.') && domain.endsWith(nd.slice(1)));
      });

    if (!info?.valid || !domainOk || (expiry && expiry.getTime() <= Date.now())) {
      const code = !domainOk
        ? 'domain_mismatch'
        : expiry && expiry.getTime() <= Date.now()
          ? 'expired'
          : info?.code || 'invalid_token';
      this.logger.warn(`[License] Demo licence not usable: ${code}`);
      this.featureFlags.setLicenseInfo(
        { valid: false, code, demo: true, licenseStatus: 'demo' },
        { state: 'locked', readOnly: false, demo: true },
      );
      return false;
    }

    const licenseInfo = {
      ...stored,
      ...info,
      // Demo entitlements are explicit/authoritative, never grandfathered.
      features: [
        ...new Set([
          'catalogue_v2',
          ...(Array.isArray(info?.features) ? info.features : []),
        ]),
      ],
      valid: true,
      demo: true,
      licenseStatus: 'demo',
      entitlementToken: token,
      publicJwk,
    };
    this.featureFlags.setLicenseInfo(licenseInfo, {
      state: 'demo',
      readOnly: false,
      demo: true,
      graceUntil: null,
      trialEndsAt: null,
    });
    this.logger.log('[License] Demo licence active (local entitlement)');
    this.scheduleRevalidation(
      expiry
        ? Math.min(
            DEFAULT_REVALIDATE_MS,
            Math.max(expiry.getTime() - Date.now(), 1_000),
          )
        : DEFAULT_REVALIDATE_MS,
    );
    return true;
  }

  /**
   * POST /license/demo-provision — only when LICENSE_DEMO_MODE=true.
   * Issues a local demo entitlement for the current domain and stores it as
   * the activation (keymateUrl column = 'demo://local').
   */
  async demoProvision(
    body: { features?: string[] | '*'; days?: number } = {},
    domain?: string,
    actorUserId?: string,
    actorIp?: string,
  ) {
    if (this.env('LICENSE_DEMO_MODE') !== 'true') {
      throw new ForbiddenException(
        'Demo provisioning is disabled. Set LICENSE_DEMO_MODE=true to enable it.',
      );
    }
    // Real licence wins: a demo preset must never overwrite a stored
    // StackMate activation (All preset after a sync downgrade silently
    // re-opened every feature and destroyed the real activation row).
    // Presets are only for installations with no real licence — no
    // activation at all, or an existing demo activation being re-preset.
    const existing = await Promise.resolve()
      .then(() => this.licenseActivation.find())
      .catch(() => null);
    if (existing && !this.isDemoActivation(existing)) {
      throw new ForbiddenException(
        'A real licence is active on this installation. Demo presets cannot override it; sync the real licence instead.',
      );
    }
    // Explicit list is authoritative: [] is the None preset (no features
    // provisioned), NOT a missing value. Only an absent/non-array body
    // defaults to all-open. catalogue_v2 marks explicit-only resolution
    // so grandfathered defaultOpen keys stay closed (inbox/channels lock).
    const features =
      body.features === '*'
        ? ['*']
        : Array.isArray(body.features)
          ? [...new Set(['catalogue_v2', ...body.features])]
          : ['*'];
    const days = Math.min(Math.max(Math.floor(body.days ?? 30) || 30, 1), 365);
    const normalizedDomain = normalizeDomain(domain);

    let token: string | undefined;
    let publicJwk: any;
    let issuedInfo: any;
    let issuedLicenseKey: string | undefined;
    const issued = await this.featureFlags
      .issueDemoEntitlement({
        features,
        domain: normalizedDomain,
        domains: normalizedDomain ? [normalizedDomain] : [],
        days,
        expiresInDays: days,
        productCode: this.productCode(),
      })
      .catch(() => null);
    if (issued) {
      token =
        typeof issued === 'string'
          ? issued
          : issued.token || issued.entitlementToken;
      publicJwk = issued.publicJwk || issued.publicKeyJwk || issued.jwk;
      issuedInfo = issued.licenseInfo || issued.info || issued.license;
      issuedLicenseKey = issued.licenseKey;
    }
    if (!token) {
      const local = issueLocalDemoEntitlement({
        features,
        domain: normalizedDomain,
        days,
        productCode: this.productCode(),
      });
      token = local.token;
      publicJwk = local.publicJwk;
      issuedInfo = {
        valid: true,
        features: local.payload.features,
        domains: local.payload.domains,
        expiry: new Date(local.payload.exp * 1000).toISOString(),
      };
    }

    const expiry =
      issuedInfo?.expiry ||
      issuedInfo?.expiresAt ||
      new Date(Date.now() + days * DAY_MS).toISOString();
    const licenseInfo = {
      ...issuedInfo,
      valid: true,
      demo: true,
      licenseStatus: 'demo',
      features: Array.isArray(issuedInfo?.features)
        ? [...new Set(['catalogue_v2', ...issuedInfo.features])]
        : features,
      domains:
        issuedInfo?.domains?.length
          ? issuedInfo.domains
          : normalizedDomain
            ? [normalizedDomain]
            : [],
      expiry,
      plan: issuedInfo?.plan || {
        id: 'demo',
        name: 'Demo',
        planType: 'demo',
        price: 0,
      },
      entitlementToken: token,
      publicJwk,
    };

    await this.licenseActivation.activate({
      licenseKey: issuedLicenseKey || token,
      keymateUrl: DEMO_URL,
      domain: normalizedDomain,
      licenseInfo,
      actorUserId,
      actorIp,
    });
    this.featureFlags.setLicenseInfo(licenseInfo, {
      state: 'demo',
      readOnly: false,
      demo: true,
      graceUntil: null,
      trialEndsAt: null,
    });
    const expiryDate = parseDate(expiry);
    this.scheduleRevalidation(
      expiryDate
        ? Math.min(
            DEFAULT_REVALIDATE_MS,
            Math.max(expiryDate.getTime() - Date.now(), 1_000),
          )
        : DEFAULT_REVALIDATE_MS,
    );

    this.invalidateStorefrontLicenseCache();
    return {
      success: true,
      state: 'demo',
      demo: true,
      features: this.featureFlags.getActiveFeatures(),
      expiry,
      demoEndsAt: expiry,
      license: this.sanitizeLicense(licenseInfo),
    };
  }

  // ── Activation / sync ────────────────────────────────────────────────────

  async activateWithStackMate(
    licenseKey: string,
    domain: string,
    apiKey?: string,
    actorUserId?: string,
    actorIp?: string,
    opts: { revalidation?: boolean } = {},
  ) {
    try {
      if (opts.revalidation) {
        await this.revalidateStoredLicense(licenseKey, domain, apiKey);
      } else {
        await this.ensureInstallationId();
        await this.featureFlags.initializeWithEngine(licenseKey, domain, apiKey);
      }
      const lic = this.featureFlags.getLicense();

      if (lic?.valid) {
        const enriched = {
          ...lic,
          // Real StackMate verdict: never persist a demo flag that a
          // later boot/sync could mistake for a local demo licence.
          demo: false,
          lastCheckIn: lic.lastCheckIn || new Date().toISOString(),
        };
        // Reuse the boot state machine (grace/trial/demo/expired handling)
        // without its persistence, which activate() below owns.
        const usable = await this.applyVerificationResult(
          enriched,
          null,
          { licenseKey, domain, apiKey },
          { persist: false },
        );
        if (!usable) {
          const code =
            this.featureFlags.getLicense()?.code || 'expired';
          return {
            success: false,
            error: code,
            message: friendlyError(code),
            license: lic,
            state: this.featureFlags.getRuntimeStatus().state,
          };
        }
        this.invalidateStorefrontLicenseCache();
        await this.licenseActivation.activate({
          licenseKey,
          // Column name is historical; it now stores the StackMate URL
          // (or 'demo://local' for demo activations).
          keymateUrl: this.stackmateUrl(),
          domain,
          apiKey,
          licenseInfo: enriched,
          // Recorded so a license change is attributable.
          actorUserId,
          actorIp,
        });
        return {
          success: true,
          // EFFECTIVE features (explicit + alias/grandfathered) so the
          // admin purges its cached feature set to exactly what the
          // backend guards now allow — raw licence.features would leave
          // removed features usable from stale cache (or wrongly lock
          // grandfathered ones) until a full reload.
          features: this.featureFlags.getActiveFeatures(),
          license: enriched,
          state: this.featureFlags.getRuntimeStatus().state,
          readOnly: this.featureFlags.getRuntimeStatus().readOnly,
        };
      }

      const code = lic?.code || 'validation_failed';
      // A failed manual activation must not brick a still-stored licence:
      // restore its cached grace state. During sync (same stored key) a
      // terminal verdict locks, a transient one enters grace.
      const existing = await Promise.resolve()
        .then(() => this.licenseActivation.find())
        .catch(() => null);
      if (existing && !this.isDemoActivation(existing)) {
        if (opts.revalidation && TERMINAL_CODES.has(code)) {
          this.lock(code);
        } else {
          const applied = this.applyCachedGrace(
            existing,
            existing.licenseInfo,
          );
          if (!applied && opts.revalidation) this.lock(code);
          else if (!applied) {
            this.featureFlags.setLicenseInfo(
              { valid: false, code },
              { state: 'locked', readOnly: false },
            );
          }
        }
      } else if (TRANSIENT_CODES.has(code) || TERMINAL_CODES.has(code)) {
        this.lock(code);
      }
      // No stored licence: re-check soon so an active trial (overwritten
      // above by the failed attempt) is restored without a restart.
      if (existing) this.scheduleFromLicense(lic);
      else this.scheduleRevalidation(60_000);
      const runtime = this.featureFlags.getRuntimeStatus();
      return {
        success: false,
        error: code,
        message: friendlyError(
          code,
          'Activation failed. Please check your license key.',
        ),
        license: lic,
        state: runtime.state,
        readOnly: runtime.readOnly,
        graceUntil: runtime.graceUntil,
      };
    } catch (err: any) {
      const existing = await Promise.resolve()
        .then(() => this.licenseActivation.find())
        .catch(() => null);
      if (existing) this.applyCachedGrace(existing, existing.licenseInfo);
      const runtime = this.featureFlags.getRuntimeStatus();
      return {
        success: false,
        error: 'stackmate_unreachable',
        message: friendlyError('stackmate_unreachable'),
        detail: err.message,
        state: runtime.state,
        readOnly: runtime.readOnly,
        graceUntil: runtime.graceUntil,
      };
    }
  }

  /** @deprecated Renamed to activateWithStackMate; kept for old callers. */
  async activateWithKeymate(
    licenseKey: string,
    domain: string,
    apiKey?: string,
    actorUserId?: string,
    actorIp?: string,
  ) {
    return this.activateWithStackMate(
      licenseKey,
      domain,
      apiKey,
      actorUserId,
      actorIp,
    );
  }

  /**
   * Re-verify the stored license ("Sync & Revalidate").
   *
   * Reads the stored key regardless of the row's current status — gating on
   * `status === 'active'` made revalidation a permanent deadlock once
   * anything wrote `invalid`.
   *
   * Domain handling is self-healing: StackMate is asked about the *current*
   * hostname first, and on `domain_mismatch` the *stored* domain is retried.
   * Transient failures enter cached grace and never persist `invalid`;
   * terminal failures lock and persist.
   */
  async sync(currentDomain?: string) {
    const activation = await this.licenseActivation.find();
    if (!activation) {
      return {
        success: false,
        error: 'not_found',
        message: 'No license found to sync.',
      };
    }
    let creds;
    try {
      creds = await this.licenseActivation.getDecryptedCredentials();
    } catch {
      return {
        success: false,
        error: 'decryption_failed',
        message: 'Failed to decrypt stored credentials.',
      };
    }
    if (!creds) {
      return {
        success: false,
        error: 'not_found',
        message: 'License credentials not found.',
      };
    }

    if (this.isDemoActivation(activation, creds)) {
      const ok = await this.validateDemoActivation(activation, creds);
      this.invalidateStorefrontLicenseCache();
      return ok
        ? {
            success: true,
            state: 'demo',
            // Honest sync provenance: a local demo preset never contacts
            // StackMate. Admin must surface this as an error toast, not
            // "synced and revalidated" — otherwise a demo row
            // masquerades as a real licence sync (last-seen old).
            source: 'demo-local',
            validated: false,
            message:
              'This installation is on a local demo licence preset, so sync did not contact StackMate. Re-activate the real licence key to sync with StackMate.',
            features: this.featureFlags.getActiveFeatures(),
            license: this.sanitizeLicense(this.featureFlags.getLicense()),
          }
        : {
            success: false,
            error: this.featureFlags.getLicense()?.code || 'invalid_token',
            message: friendlyError(
              this.featureFlags.getLicense()?.code,
              'Demo licence is no longer valid.',
            ),
            state: 'locked',
          };
    }

    const oldFeatures = this.featureFlags.getActiveFeatures();
    const { licenseKey, domain: storedDomain, apiKey } = creds;

    const current = normalizeDomain(currentDomain);
    const stored = normalizeDomain(storedDomain);

    let result = await this.activateWithStackMate(
      licenseKey,
      current ?? stored ?? '',
      apiKey || undefined,
      undefined,
      undefined,
      { revalidation: true },
    );

    if (
      !result.success &&
      result.error === 'domain_mismatch' &&
      stored &&
      stored !== current
    ) {
      result = await this.activateWithStackMate(
        licenseKey,
        stored,
        apiKey || undefined,
        undefined,
        undefined,
        { revalidation: true },
      );
    }

    if (result.success) {
      (result as any).source = 'stackmate';
      (result as any).validated = true;
      if (!(await this.prisma.isRestoreWriteBlocked())) {
        await this.licenseActivation.updateLicenseInfo(result.license);
      }
      const newFeatures = result.license?.features ?? [];
      await this.handleDowngrade(oldFeatures, newFeatures);
      return result;
    }

    if (result.error && TERMINAL_CODES.has(result.error)) {
      if (!(await this.prisma.isRestoreWriteBlocked())) {
        await this.licenseActivation.deactivate(result.error);
      }
      this.invalidateStorefrontLicenseCache();
    }
    // Transient failures: cached grace (or locked) already applied; the
    // stored row stays untouched so the next sync/restart can recover.
    (result as any).source = 'stackmate';
    (result as any).validated = false;
    return result;
  }

  private async handleDowngrade(oldFeatures: string[], newFeatures: string[]) {
    const newSet = new Set(newFeatures);
    const removed = oldFeatures.filter((f) => !newSet.has(f));

    for (const feature of removed) {
      switch (feature) {
        case 'admin_inventory':
          await this.revertInventoryControlledProducts();
          break;
      }
    }
  }

  private async revertInventoryControlledProducts() {
    const result = await this.prisma.product.updateMany({
      where: { availabilityMode: 'INVENTORY_CONTROLLED' },
      data: { availabilityMode: 'MANAGED_STOCK' },
    });
    if (result.count > 0) {
      this.logger.log(
        `[License] Downgrade: reverted ${result.count} products from INVENTORY_CONTROLLED to MANAGED_STOCK`,
      );
    }
  }

  // ── Status ───────────────────────────────────────────────────────────────

  private sanitizeLicense(lic: any) {
    if (!lic || typeof lic !== 'object') return lic ?? null;
    const { entitlementToken, token, publicJwk, ...rest } = lic;
    return rest;
  }

  /**
   * @param includeDetails when false (anonymous callers) the response is
   * reduced to what the sign-in screen needs; plan/price/limits/domains and
   * the full license object are admin-only. Effective features, state,
   * readOnly, trial/grace deadlines and the StackMate dashboard URL are
   * always returned — the admin UI gates on them.
   */
  getStatus(opts: { includeDetails?: boolean } = {}) {
    const includeDetails = opts.includeDetails !== false;
    const lic = this.featureFlags.getLicense();
    const runtime = this.featureFlags.getRuntimeStatus();
    const skipCheck = process.env.SKIP_LICENSE_CHECK === 'true';

    let state: string = runtime.state;
    if (skipCheck) state = 'active';
    else if (state === 'uninitialized' && lic?.valid) state = 'active';
    else if (state === 'uninitialized' && lic && !lic.valid) {
      state =
        lic.code === 'unreachable' || lic.code === 'offline_cache'
          ? 'grace'
          : lic.code === 'expired'
            ? 'expired'
            : 'locked';
    }

    const active =
      skipCheck ||
      ['active', 'trial', 'grace', 'readOnly', 'demo'].includes(state);
    const features = skipCheck
      ? ['*']
      : this.featureFlags.getActiveFeatures();

    const messages: Record<string, string> = {
      active: `License active — ${planName(lic?.plan)} plan`,
      trial: runtime.trialEndsAt
        ? `Trial active until ${runtime.trialEndsAt}`
        : 'Trial active',
      grace: runtime.graceUntil
        ? `StackMate unreachable — read-only grace until ${runtime.graceUntil}`
        : 'Read-only grace period',
      readOnly: 'License is read-only — please renew to make changes',
      demo: 'Demo licence active',
      expired: friendlyError('expired'),
      locked: friendlyError(lic?.code, 'License not activated'),
      uninitialized: 'License not activated',
    };

    return {
      active,
      state,
      readOnly: runtime.readOnly || state === 'grace' || state === 'readOnly',
      trialEndsAt: runtime.trialEndsAt,
      graceUntil: runtime.graceUntil,
      demo: runtime.demo || state === 'demo',
      demoMode: process.env.LICENSE_DEMO_MODE === 'true',
      // EFFECTIVE features (explicit + alias/grandfathered, '*' preserved,
      // [] when locked) — exactly what the backend guards allow.
      features,
      dashboardUrl: this.dashboardUrl(),
      message: messages[state] || friendlyError(lic?.code, 'License not activated'),
      code: lic?.code || null,
      ...(includeDetails ? { license: this.sanitizeLicense(lic) } : {}),
    };
  }
}
