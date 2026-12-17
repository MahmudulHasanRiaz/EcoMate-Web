import { ApiClient, type StackMateResponse } from './api-client';
import {
  DEFAULT_PRODUCT_CODE,
  entitlementToLicenseInfo,
  licenseStatusFailure,
  normalizeDomain,
  verifyEntitlementToken,
  type EntitlementResult,
} from './entitlement';
import { verifyToken } from './verifier';
import type {
  LicenseEngineOptions,
  LicenseInfo,
  LicensePayload,
  SigningKeyJwk,
  StackMateLicenseData,
} from './types';

interface StoredCredentials {
  licenseKey: string;
  domain?: string;
  apiKey?: string;
}

function failureCodeFor(response: StackMateResponse): string {
  // StackMate error codes are SCREAMING_SNAKE (ACTIVATION_LIMIT_REACHED);
  // consumers compare lowercase codes, so normalise once here.
  if (response.code) return response.code.toLowerCase();
  if (response.status === 404) return 'not_found';
  if (response.status === 401 || response.status === 403) return 'unauthorized';
  // 5xx is a server-side/transient failure, not a verdict on the licence:
  // `unreachable` keeps consumers from terminally deactivating on an outage.
  if (response.status >= 500) return 'unreachable';
  return 'validation_failed';
}

export class LicenseEngine {
  private apiClient: ApiClient | null = null;
  private licenseInfo: LicenseInfo | null = null;
  private credentials: StoredCredentials | null = null;
  private productCode: string;
  private issuer?: string;

  constructor(options?: LicenseEngineOptions) {
    this.productCode = options?.productCode || DEFAULT_PRODUCT_CODE;
    this.issuer = options?.issuer;
    const baseUrl = options?.stackmateUrl || options?.keymateUrl;
    if (baseUrl) {
      this.apiClient = new ApiClient(baseUrl, options?.apiKey, {
        productCode: this.productCode,
        environment: options?.environment,
        installationId: options?.installationId,
        signingKeysCacheTtlMs: options?.signingKeysCacheTtlMs,
        requestTimeoutMs: options?.requestTimeoutMs,
        fetchFn: options?.fetchFn,
      });
    }
  }

  /** Persisted installation identity from the host app (see ApiClient). */
  setInstallationId(installationId: string): void {
    this.apiClient?.setInstallationId(installationId);
  }

  getLicense(): LicenseInfo | null {
    return this.licenseInfo;
  }

  /**
   * Activate then validate against StackMate and verify the returned
   * entitlement token locally. Signature kept from the KeyMate era:
   * `verify(licenseKey, domain, apiKey)`.
   */
  async verify(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<LicenseInfo> {
    if (!this.apiClient) {
      this.licenseInfo = { valid: false, code: 'engine_unavailable' };
      return this.licenseInfo;
    }
    this.credentials = { licenseKey, domain, apiKey };
    try {
      const activation = await this.apiClient.activate(licenseKey, domain, apiKey);
      if (!activation.ok || activation.data?.valid === false) {
        this.licenseInfo = this.responseFailure(activation);
        return this.licenseInfo;
      }
      const validation = await this.apiClient.validate(licenseKey, domain, apiKey);
      this.licenseInfo = await this.licenseFromResponse(
        validation,
        domain,
        activation.data,
      );
    } catch (err: any) {
      this.licenseInfo = { valid: false, code: 'unreachable', detail: err?.message };
    }
    return this.licenseInfo;
  }

  /**
   * Heartbeat re-validation. With no arguments it reuses the credentials
   * from the last `verify()`; explicit arguments override them.
   */
  async validate(
    licenseKey?: string,
    domain?: string,
    apiKey?: string,
  ): Promise<LicenseInfo> {
    if (!this.apiClient) {
      this.licenseInfo = { valid: false, code: 'engine_unavailable' };
      return this.licenseInfo;
    }
    const creds: StoredCredentials | null = licenseKey
      ? { licenseKey, domain, apiKey }
      : this.credentials;
    if (!creds) {
      this.licenseInfo = {
        valid: false,
        code: 'not_verified',
        detail: 'No license has been verified yet.',
      };
      return this.licenseInfo;
    }
    this.credentials = creds;
    try {
      const validation = await this.apiClient.validate(
        creds.licenseKey,
        creds.domain,
        creds.apiKey,
      );
      this.licenseInfo = await this.licenseFromResponse(validation, creds.domain);
    } catch (err: any) {
      this.licenseInfo = { valid: false, code: 'unreachable', detail: err?.message };
    }
    return this.licenseInfo;
  }

  /**
   * Deactivate this installation on StackMate (best-effort) and clear all
   * local licence state. Returns whether the server acknowledged; local
   * state is cleared either way.
   */
  async deactivate(
    licenseKey?: string,
    domain?: string,
    apiKey?: string,
  ): Promise<boolean> {
    const creds: StoredCredentials | null = licenseKey
      ? { licenseKey, domain, apiKey }
      : this.credentials;
    let acknowledged = true;
    if (this.apiClient && creds) {
      try {
        const response = await this.apiClient.deactivate(
          creds.licenseKey,
          creds.domain,
          creds.apiKey,
        );
        acknowledged = response.ok && response.data?.valid !== false;
      } catch {
        acknowledged = false;
      }
    }
    this.credentials = null;
    this.licenseInfo = null;
    return acknowledged;
  }

  private responseFailure(response: StackMateResponse): LicenseInfo {
    return {
      valid: false,
      code: failureCodeFor(response),
      detail: response.detail,
      licenseNumber: response.data?.license_number,
      licenseStatus: response.data?.license_status,
    };
  }

  private async licenseFromResponse(
    response: StackMateResponse,
    domain?: string,
    activationData?: StackMateLicenseData,
  ): Promise<LicenseInfo> {
    if (!this.apiClient) return { valid: false, code: 'engine_unavailable' };
    if (!response.ok || !response.data || response.data.valid === false) {
      return this.responseFailure(response);
    }
    const data = response.data;

    const statusFailure = licenseStatusFailure(data.license_status);
    if (statusFailure) {
      return {
        valid: false,
        code: statusFailure.code,
        detail: statusFailure.detail,
        licenseNumber: data.license_number,
        licenseStatus: data.license_status,
      };
    }

    const boundDomain =
      data.activation?.domain_normalized ??
      activationData?.activation?.domain_normalized;
    const expectedDomain = normalizeDomain(domain);
    const normalizedBound = normalizeDomain(boundDomain);
    if (expectedDomain && normalizedBound && expectedDomain !== normalizedBound) {
      return {
        valid: false,
        code: 'domain_mismatch',
        detail: `License is activated for "${normalizedBound}", not "${expectedDomain}".`,
        licenseNumber: data.license_number,
        licenseStatus: data.license_status,
        domains: [normalizedBound],
      };
    }

    if (!data.entitlement_token) {
      return {
        valid: false,
        code: 'invalid_token',
        detail: 'StackMate response did not include an entitlement token.',
        licenseNumber: data.license_number,
        licenseStatus: data.license_status,
      };
    }

    let result = await this.verifyWithSigningKeys(data.entitlement_token, domain);
    if (!result.valid && result.code === 'unknown_signing_key') {
      // Key rotation: the cached keys may predate the signing key. Refresh
      // once and retry before failing closed.
      result = await this.verifyWithSigningKeys(data.entitlement_token, domain, true);
    }

    return entitlementToLicenseInfo(result, {
      licenseNumber: data.license_number,
      licenseStatus: data.license_status,
      entitlementExpiresAt: data.entitlement_expires_at,
      expiry: data.entitlement_expires_at,
      nextValidationAfter: data.next_validation_after,
      domains: normalizedBound ? [normalizedBound] : undefined,
      lastCheckIn: new Date().toISOString(),
    });
  }

  private async verifyWithSigningKeys(
    token: string,
    domain?: string,
    forceRefresh = false,
  ): Promise<EntitlementResult> {
    const keys = await this.apiClient!.getSigningKeys(forceRefresh);
    return verifyEntitlementToken(token, keys, {
      productCode: this.productCode,
      domain,
      issuer: this.issuer,
    });
  }

  canUseFeature(license: LicenseInfo, featureKey: string): boolean {
    if (!license.valid) return false;
    if (license.features?.includes('*')) return true;
    return license.features?.includes(featureKey) ?? false;
  }

  /**
   * Install an entitlement token verified against a single public JWK —
   * the local demo path (`issueDemoEntitlement`). Same claims checks as a
   * StackMate-issued token, including domain binding when `domain` is given.
   */
  setEntitlementToken(
    token: string,
    publicJwk: SigningKeyJwk,
    domain?: string,
  ): LicenseInfo {
    const result = verifyEntitlementToken(token, [publicJwk], {
      productCode: this.productCode,
      domain,
      issuer: this.issuer,
    });
    this.licenseInfo = entitlementToLicenseInfo(result, {
      lastCheckIn: new Date().toISOString(),
    });
    return this.licenseInfo;
  }

  /** Legacy HS256 token path, kept for pre-StackMate installs. */
  setLicense(token: string): LicenseInfo {
    const result = verifyToken(token);
    if (!result.valid || !result.payload) {
      this.licenseInfo = { valid: false, code: result.reason || 'validation_failed' };
      return this.licenseInfo;
    }
    const payload: LicensePayload = result.payload;
    this.licenseInfo = {
      valid: true,
      features: payload.features,
      domains: payload.domains,
      limits: payload.limits,
      expiry: payload.exp ? new Date(payload.exp * 1000).toISOString() : undefined,
      plan: { id: payload.plan, name: payload.plan, planType: '', price: 0 },
    };
    return this.licenseInfo;
  }

  checkIn(): boolean {
    return this.licenseInfo !== null && this.licenseInfo.valid === true;
  }
}
