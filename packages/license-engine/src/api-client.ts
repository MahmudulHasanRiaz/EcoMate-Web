import { DEFAULT_PRODUCT_CODE, siteUrlFor } from './entitlement';
import { getMachineId } from './machine-id';
import type { SigningKeyJwk, StackMateLicenseData } from './types';

export interface ApiClientOptions {
  productCode?: string;
  environment?: string;
  installationId?: string;
  signingKeysCacheTtlMs?: number;
  requestTimeoutMs?: number;
  fetchFn?: typeof fetch;
}

/** Normalised StackMate response envelope. */
export interface StackMateResponse {
  ok: boolean;
  status: number;
  data?: StackMateLicenseData;
  code?: string;
  detail?: string;
}

const DEFAULT_SIGNING_KEYS_TTL_MS = 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Accept an origin-only STACKMATE_API_URL (e.g. https://sm.example.com) as
 * well as the full API base (https://sm.example.com/api/v1). StackMate
 * routes live under /api/v1/licenses/*; posting to {origin}/licenses/*
 * hits the admin SPA / NOT_FOUND, which reads as a missing licence.
 */
export function normalizeStackMateBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  try {
    const url = new URL(trimmed);
    const path = url.pathname.replace(/\/+$/, '');
    if (path === '') url.pathname = '/api/v1';
    else if (path === '/api') url.pathname = '/api/v1';
    else url.pathname = path;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return trimmed;
  }
}

/**
 * Client for the StackMate licensing contract:
 *   POST {base}/licenses/activate
 *   POST {base}/licenses/validate
 *   POST {base}/licenses/deactivate
 *   GET  {base}/licenses/signing-keys
 * Activate/validate/deactivate share the body
 * `{license_key, product_code, installation_id, site_url, environment}` and
 * answer `{data: {...}}`; signing-keys answers `{data: {keys: [JWK...]}}`
 * and is cached in memory.
 */
export class ApiClient {
  private baseUrl: string;
  private defaultApiKey?: string;
  private productCode: string;
  private environment: string;
  private installationId: string;
  private signingKeysTtlMs: number;
  private timeoutMs: number;
  private fetchFn: typeof fetch;
  private signingKeysCache: { keys: SigningKeyJwk[]; fetchedAt: number } | null =
    null;
  private signingKeysInFlight: Promise<SigningKeyJwk[]> | null = null;

  constructor(baseUrl: string, apiKey?: string, options: ApiClientOptions = {}) {
    this.baseUrl = normalizeStackMateBaseUrl(baseUrl);
    this.defaultApiKey = apiKey;
    this.productCode = options.productCode || DEFAULT_PRODUCT_CODE;
    this.environment =
      options.environment ||
      (typeof process !== 'undefined' && process.env?.NODE_ENV) ||
      'production';
    this.installationId = options.installationId || getMachineId();
    this.signingKeysTtlMs =
      options.signingKeysCacheTtlMs ?? DEFAULT_SIGNING_KEYS_TTL_MS;
    this.timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  /** Override the installation identity (persisted by the host app in its
   * database so redeploys/containers keep the same StackMate seat). */
  setInstallationId(installationId: string): void {
    if (installationId) this.installationId = installationId;
  }

  private licenseBody(licenseKey: string, domain?: string) {
    return {
      license_key: licenseKey,
      product_code: this.productCode,
      installation_id: this.installationId,
      site_url: siteUrlFor(domain),
      environment: this.environment,
    };
  }

  private async postLicense(
    path: string,
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    const key = apiKey || this.defaultApiKey;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (key) headers['X-API-Key'] = key;
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(this.licenseBody(licenseKey, domain)),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return this.parseResponse(res);
  }

  private async parseResponse(res: Response): Promise<StackMateResponse> {
    let raw: any = null;
    try {
      raw = await res.json();
    } catch {
      raw = null;
    }
    const data: StackMateLicenseData | undefined =
      raw?.data && typeof raw.data === 'object' ? raw.data : undefined;
    const errorObject =
      raw?.error && typeof raw.error === 'object' ? raw.error : undefined;
    const code: string | undefined =
      data?.code ??
      data?.error_code ??
      errorObject?.code ??
      (typeof raw?.error === 'string' ? raw.error : undefined) ??
      raw?.code;
    const detail: string | undefined =
      data?.detail ??
      data?.message ??
      errorObject?.message ??
      raw?.message ??
      raw?.detail;
    return { ok: res.ok, status: res.status, data, code, detail };
  }

  activate(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    return this.postLicense('/licenses/activate', licenseKey, domain, apiKey);
  }

  validate(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    return this.postLicense('/licenses/validate', licenseKey, domain, apiKey);
  }

  deactivate(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    return this.postLicense('/licenses/deactivate', licenseKey, domain, apiKey);
  }

  /**
   * Published Ed25519 signing keys, cached in memory for the configured TTL.
   * `forceRefresh` bypasses the cache (unknown-kid recovery); a failed
   * refresh falls back to the stale cache when one exists.
   */
  async getSigningKeys(forceRefresh = false): Promise<SigningKeyJwk[]> {
    const cache = this.signingKeysCache;
    if (
      !forceRefresh &&
      cache &&
      Date.now() - cache.fetchedAt < this.signingKeysTtlMs
    ) {
      return cache.keys;
    }
    if (this.signingKeysInFlight) return this.signingKeysInFlight;

    const request = (async (): Promise<SigningKeyJwk[]> => {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.defaultApiKey) headers['X-API-Key'] = this.defaultApiKey;
        const res = await this.fetchFn(`${this.baseUrl}/licenses/signing-keys`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) {
          throw new Error(`signing-keys request failed with HTTP ${res.status}`);
        }
        const raw: any = await res.json();
        const keys: unknown = raw?.data?.keys ?? raw?.keys;
        if (!Array.isArray(keys)) {
          throw new Error('signing-keys response did not contain a keys array');
        }
        const jwks = keys.filter(
          (k): k is SigningKeyJwk =>
            !!k && typeof k === 'object' && typeof (k as any).x === 'string',
        );
        this.signingKeysCache = { keys: jwks, fetchedAt: Date.now() };
        return jwks;
      } catch (err) {
        if (this.signingKeysCache) return this.signingKeysCache.keys;
        throw err;
      } finally {
        this.signingKeysInFlight = null;
      }
    })();
    this.signingKeysInFlight = request;
    return request;
  }

  /** Legacy alias: activate, then validate; returns the validate response. */
  async verify(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    const activation = await this.activate(licenseKey, domain, apiKey);
    if (!activation.ok || activation.data?.valid === false) return activation;
    return this.validate(licenseKey, domain, apiKey);
  }

  /** Legacy alias for the validate heartbeat. */
  checkIn(
    licenseKey: string,
    domain?: string,
    apiKey?: string,
  ): Promise<StackMateResponse> {
    return this.validate(licenseKey, domain, apiKey);
  }
}
