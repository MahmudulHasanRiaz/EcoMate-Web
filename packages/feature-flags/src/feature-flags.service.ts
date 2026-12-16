import { Injectable, Optional } from '@nestjs/common';
import {
  DEPENDENCY_MAP,
  dependenciesMet,
  effectiveFeatures,
  resolveFeatureAccess,
} from '@ecomate/shared-types';
import { LicenseEngine } from '@ecomate/license-engine';

@Injectable()
export class FeatureFlagsService {
  private activeFeatures: Set<string> = new Set();
  private license: any = null;
  private licenseEngine: LicenseEngine | null = null;

  constructor(@Optional() licenseEngine?: LicenseEngine) {
    if (licenseEngine) {
      this.licenseEngine = licenseEngine;
    }
  }

  canUse(featureKey: string): boolean {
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
      if (this.licenseEngine) {
        return this.licenseEngine.canUseFeature(this.license, featureKey);
      }
      return false;
    }
    return resolveFeatureAccess([...this.activeFeatures], featureKey);
  }

  getActiveFeatures(): string[] {
    // Preserve the wildcard: every consumer treats '*' as "all features open".
    // Returning [] here would silently close every feature for a '*' license.
    if (this.license?.features?.includes('*')) return ['*'];
    // Effective set (explicit + alias-opened + grandfathered), so the
    // admin UI never shows locked+upgrade for a feature the backend
    // guard would allow, and vice versa.
    if (this.license?.features) return effectiveFeatures(this.license.features);
    return effectiveFeatures([...this.activeFeatures]);
  }

  setLicense(features: string[]) {
    this.activeFeatures = new Set(features);
    this.license = { valid: true, features };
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

  async initializeWithEngine(licenseKey: string, domain?: string, apiKey?: string) {
    if (this.licenseEngine) {
      try {
        const result = await this.licenseEngine.verify(licenseKey, domain, apiKey);
        if (result.valid) {
          this.license = result;
          return;
        }
        this.license = { valid: false, code: result.code || 'validation_failed', detail: result.detail };
        return;
      } catch (err: any) {
        this.license = { valid: false, code: 'unreachable', detail: err.message };
        return;
      }
    }
    this.license = { valid: false, code: 'engine_unavailable' };
  }

  isReady(): boolean {
    return this.license !== null || this.activeFeatures.size > 0;
  }

  getLicense(): any {
    return this.license;
  }
}
