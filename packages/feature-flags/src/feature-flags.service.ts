import { Injectable, Optional } from '@nestjs/common';
import {
  DEPENDENCY_MAP,
  dependenciesMet,
  effectiveFeatures,
  resolveFeatureAccess,
} from '@ecomate/shared-types';
import { LicenseEngine } from '@ecomate/license-engine';

/**
 * Runtime licence state, decided by the backend LicenseService (boot +
 * periodic revalidation, never per-request) and read by the guards.
 *
 * - active:  StackMate verified the licence.
 * - trial:   fresh install, 30-day all-open trial, no activation yet.
 * - grace:   StackMate unreachable / past expiry inside the grace window —
 *            cached features stay open, admin is read-only.
 * - readOnly: alias state for grace-style read-only operation.
 * - demo:    locally provisioned demo entitlement (LICENSE_DEMO_MODE).
 * - expired / locked / invalid: terminal — admin locked except
 *            /license/* and /auth/*; public/storefront unaffected.
 * - uninitialized: boot validation has not run yet.
 */
export type LicenseRuntimeState =
  | 'active'
  | 'trial'
  | 'grace'
  | 'readOnly'
  | 'demo'
  | 'expired'
  | 'locked'
  | 'invalid'
  | 'uninitialized';

export interface LicenseRuntimeStatus {
  state: LicenseRuntimeState;
  readOnly: boolean;
  trialEndsAt: string | null;
  graceUntil: string | null;
  demo: boolean;
}

const LOCKED_STATES: ReadonlySet<string> = new Set([
  'expired',
  'locked',
  'invalid',
]);

@Injectable()
export class FeatureFlagsService {
  private activeFeatures: Set<string> = new Set();
  private license: any = null;
  private licenseEngine: LicenseEngine | null = null;
  private runtime: LicenseRuntimeStatus = {
    state: 'uninitialized',
    readOnly: false,
    trialEndsAt: null,
    graceUntil: null,
    demo: false,
  };

  constructor(@Optional() licenseEngine?: LicenseEngine) {
    if (licenseEngine) {
      this.licenseEngine = licenseEngine;
    }
  }

  canUse(featureKey: string): boolean {
    // Terminal states close every feature, including grandfathered ones.
    if (LOCKED_STATES.has(this.runtime.state)) return false;
    // Shared resolution (shared-types): '*' / explicit / alias /
    // legacy-grandfathered defaultOpen. This is what keeps an existing
    // client's license behaving exactly as before the 2026-12 parity
    // catalogue while not-yet-built micros stay closed.
    if (this.license?.valid) {
      const features: string[] = this.license.features ?? [];
      if (resolveFeatureAccess(features, featureKey)) return true;
      // Explicit micro without its main: the engine fallback below
      // checks explicit membership only and would reopen the bypass
      // resolveFeatureAccess just closed (Phase 6 WS-E).
      if (
        features.includes(featureKey) &&
        !dependenciesMet(features, featureKey)
      ) {
        return false;
      }
      if (this.licenseEngine?.canUseFeature) {
        return this.licenseEngine.canUseFeature(this.license, featureKey);
      }
      return false;
    }
    return resolveFeatureAccess([...this.activeFeatures], featureKey);
  }

  getActiveFeatures(): string[] {
    if (LOCKED_STATES.has(this.runtime.state)) return [];
    // Preserve the wildcard: every consumer treats '*' as "all features open".
    // Returning [] here would silently close every feature for a '*' license.
    if (this.license?.features?.includes('*')) return ['*'];
    // Effective set (explicit + alias-opened + grandfathered), so the
    // admin UI never shows locked+upgrade for a feature the backend
    // guard would allow, and vice versa.
    if (this.license?.features) return effectiveFeatures(this.license.features);
    return effectiveFeatures([...this.activeFeatures]);
  }

  setLicense(
    features: string[],
    runtime?: Partial<LicenseRuntimeStatus>,
  ) {
    this.activeFeatures = new Set(features);
    this.license = { valid: true, features };
    const state = runtime?.state ?? 'active';
    this.setRuntimeStatus({
      ...runtime,
      state,
      readOnly:
        runtime?.readOnly ?? (state === 'grace' || state === 'readOnly'),
    });
  }

  /** Store a full LicenseInfo (StackMate, cached-grace or demo) + its state. */
  setLicenseInfo(info: any, runtime?: Partial<LicenseRuntimeStatus>) {
    this.license = info ?? null;
    this.activeFeatures = new Set<string>(
      Array.isArray(info?.features) ? info.features : [],
    );
    const state =
      runtime?.state ?? (info?.valid ? 'active' : 'invalid');
    this.setRuntimeStatus({
      demo: false,
      ...runtime,
      state,
      readOnly:
        runtime?.readOnly ?? (state === 'grace' || state === 'readOnly'),
    });
  }

  setRuntimeStatus(partial: Partial<LicenseRuntimeStatus>) {
    this.runtime = { ...this.runtime, ...partial };
    if (partial.state === 'grace' || partial.state === 'readOnly') {
      this.runtime.readOnly = partial.readOnly ?? true;
    }
    if (partial.state === 'demo') this.runtime.demo = partial.demo ?? true;
  }

  getRuntimeStatus(): LicenseRuntimeStatus {
    return { ...this.runtime };
  }

  /** Alias kept short for guard/status consumers. */
  getLicenseState(): LicenseRuntimeStatus {
    return this.getRuntimeStatus();
  }

  validateDependencies(features: string[]): string[] {
    const featureSet = new Set(features);
    let changed = true;
    let result = [...features];

    while (changed) {
      changed = false;
      const currentSet = new Set(result);
      result = result.filter(f => {
        const deps = DEPENDENCY_MAP[f];
        if (!deps || deps.length === 0) return true;
        const allMet = deps.every(d => currentSet.has(d));
        if (!allMet) changed = true;
        return allMet;
      });
    }

    return result;
  }

  initialize(features: string[]) {
    const validated = this.validateDependencies(features);
    this.setLicense(validated);
    return validated;
  }

  /** Host-persisted installation identity (same StackMate seat across
   * redeploys and across backend/worker processes sharing one database). */
  setInstallationId(installationId: string): void {
    (this.licenseEngine as any)?.setInstallationId?.(installationId);
  }

  /** Manual activation: activate (consume/reclaim this installation's
   * seat) then validate. Never use for boot/sync revalidation — StackMate
   * activate with a different installation_id consumes another seat and
   * fails ACTIVATION_LIMIT_REACHED at limit 1. */
  async initializeWithEngine(licenseKey: string, domain?: string, apiKey?: string) {
    return this.runEngine('verify', licenseKey, domain, apiKey);
  }

  /** Boot/sync revalidation of an already-activated licence: validate
   * only. StackMate validate signs the latest entitlement snapshot, so
   * feature increases/decreases apply without touching activation seats. */
  async revalidateWithEngine(licenseKey: string, domain?: string, apiKey?: string) {
    return this.runEngine('validate', licenseKey, domain, apiKey);
  }

  private async runEngine(
    method: 'verify' | 'validate',
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ) {
    if (this.licenseEngine) {
      try {
        const result: any = await this.licenseEngine[method](licenseKey, domain, apiKey);
        // Keep the whole LicenseInfo — graceUntil / licenseStatus /
        // entitlementToken / nextValidationAfter drive the backend's
        // grace + revalidation logic, and features/expiry are the cached
        // fallback when StackMate later becomes unreachable.
        this.license = result?.valid
          ? result
          : {
              ...result,
              valid: false,
              code: result?.code || 'validation_failed',
            };
        this.activeFeatures = new Set<string>(
          Array.isArray(result?.features) ? result.features : [],
        );
        this.setRuntimeStatus({
          state: result?.valid ? 'active' : 'invalid',
          readOnly: false,
          demo: false,
        });
        return;
      } catch (err: any) {
        this.license = { valid: false, code: 'unreachable', detail: err.message };
        this.setRuntimeStatus({ state: 'invalid', readOnly: false, demo: false });
        return;
      }
    }
    this.license = { valid: false, code: 'engine_unavailable' };
    this.setRuntimeStatus({ state: 'invalid', readOnly: false, demo: false });
  }

  /**
   * Demo entitlement helpers. The StackMate license-engine may export
   * issueDemoEntitlement / setEntitlementToken (instance or module level);
   * resolve them defensively so this package builds against either shape.
   * Returns null when the engine provides neither — the caller then uses
   * its local fallback signer/verifier.
   */
  async issueDemoEntitlement(options: Record<string, any>): Promise<any> {
    const engine: any = this.licenseEngine;
    if (typeof engine?.issueDemoEntitlement === 'function') {
      return engine.issueDemoEntitlement(options);
    }
    const mod: any = await import('@ecomate/license-engine').catch(() => null);
    if (typeof mod?.issueDemoEntitlement === 'function') {
      return mod.issueDemoEntitlement(options);
    }
    if (typeof mod?.LicenseEngine?.issueDemoEntitlement === 'function') {
      return mod.LicenseEngine.issueDemoEntitlement(options);
    }
    return null;
  }

  async setEntitlementToken(token: string, publicJwk?: any, domain?: string): Promise<any> {
    const engine: any = this.licenseEngine;
    const candidates: Array<() => Promise<any> | any> = [];
    if (typeof engine?.setEntitlementToken === 'function') {
      candidates.push(() => engine.setEntitlementToken(token, publicJwk, domain));
      candidates.push(() =>
        engine.setEntitlementToken({ token, entitlementToken: token, publicJwk, domain }),
      );
    }
    const mod: any = await import('@ecomate/license-engine').catch(() => null);
    if (typeof mod?.setEntitlementToken === 'function') {
      candidates.push(() => mod.setEntitlementToken(token, publicJwk, domain));
      candidates.push(() =>
        mod.setEntitlementToken({ token, entitlementToken: token, publicJwk, domain }),
      );
    }
    for (const attempt of candidates) {
      try {
        const result = await attempt();
        if (result?.valid) return result;
        if (result && typeof result === 'object' && 'valid' in result) {
          // A definite invalid verdict from one calling convention may just
          // mean the other convention is the real one — keep trying, but
          // remember nothing; caller falls back if all fail.
          continue;
        }
        if (result) return result;
      } catch {
        continue;
      }
    }
    return null;
  }

  isReady(): boolean {
    return this.license !== null || this.activeFeatures.size > 0;
  }

  getLicense(): any {
    return this.license;
  }

  getEngine(): any {
    return this.licenseEngine;
  }
}
