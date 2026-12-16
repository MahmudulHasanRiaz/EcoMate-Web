import { createPublicKey, verify as cryptoVerify } from 'crypto';
import type { EntitlementClaims, LicenseInfo, SigningKeyJwk } from './types';

export const DEFAULT_PRODUCT_CODE = 'ecomate-web';

const BASE64_URL = /^[A-Za-z0-9_-]+$/;

/** License statuses that still grant entitlements. Anything else fails closed. */
const ACTIVE_STATUSES = new Set([
  'active',
  'valid',
  'trial',
  'trialing',
  'grace',
  'grace_period',
  'past_due',
]);

export interface EntitlementVerifyOptions {
  productCode?: string;
  /** Expected domain/host; enforced against the token's domain claim if any. */
  domain?: string;
  /** Expected issuer; enforced only when the token carries an `iss`. */
  issuer?: string;
  /** Clock override (epoch ms) for tests. */
  nowMs?: number;
}

export interface EntitlementResult {
  valid: boolean;
  code?: string;
  detail?: string;
  claims?: EntitlementClaims;
  features: string[];
  limits: Record<string, number>;
  inGracePeriod: boolean;
  graceUntil?: string;
}

/**
 * Normalise a domain / host / URL for licence binding: lowercase, scheme,
 * port and path stripped, one leading `www.` removed, trailing dot removed.
 * Returns undefined for empty input.
 */
export function normalizeDomain(input?: string | null): string | undefined {
  if (!input) return undefined;
  let host = input.trim().toLowerCase();
  if (!host) return undefined;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return undefined;
    }
  } else {
    host = host.split('/')[0];
    if (host.startsWith('[')) {
      const close = host.indexOf(']');
      host = close >= 0 ? host.slice(0, close + 1) : host;
    } else {
      const portIdx = host.lastIndexOf(':');
      if (portIdx > 0) host = host.slice(0, portIdx);
    }
  }
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host.startsWith('www.')) host = host.slice(4);
  return host || undefined;
}

/** `site_url` value for a domain/host/URL input. */
export function siteUrlFor(domain?: string | null): string | undefined {
  if (!domain) return undefined;
  const trimmed = domain.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).origin;
    } catch {
      return undefined;
    }
  }
  const host = trimmed.split('/')[0];
  return host ? `https://${host}` : undefined;
}

function fail(code: string, detail: string): EntitlementResult {
  return { valid: false, code, detail, features: [], limits: {}, inGracePeriod: false };
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  if (!BASE64_URL.test(segment)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function toEpochSeconds(value: number | string | undefined): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  return undefined;
}

/**
 * Map a `license_status` value to a failure, or null when it grants access.
 * Absent status is not a failure (older tokens may not carry one).
 */
export function licenseStatusFailure(
  status: string | undefined,
): { code: string; detail: string } | null {
  if (!status) return null;
  const normalized = status.trim().toLowerCase();
  if (ACTIVE_STATUSES.has(normalized)) return null;
  if (normalized === 'expired') {
    return { code: 'expired', detail: 'License has expired.' };
  }
  return {
    code: 'validation_failed',
    detail: `License status is "${status}".`,
  };
}

/**
 * Verify a StackMate entitlement JWT (EdDSA / Ed25519) against published
 * signing keys. Checks signature (JWK import via node crypto), `exp`
 * (with `grace_until` extension), `nbf`, `aud` =
 * `stackmate-product:<productCode>` and `iss` when present/configured,
 * `license_status`, and the domain claim when an expected domain is given.
 * Entitlements map: boolean `true` -> feature (incl. `catalogue_v2`),
 * numeric -> limit.
 */
export function verifyEntitlementToken(
  token: string,
  keys: SigningKeyJwk[],
  options: EntitlementVerifyOptions = {},
): EntitlementResult {
  if (!token || typeof token !== 'string') {
    return fail('invalid_token', 'Entitlement token is missing.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return fail('invalid_token', 'Entitlement token is malformed.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJsonSegment(headerB64);
  const claims = decodeJsonSegment(payloadB64) as EntitlementClaims | null;
  if (!header || !claims || !BASE64_URL.test(signatureB64)) {
    return fail('invalid_token', 'Entitlement token is malformed.');
  }
  if (header.alg !== 'EdDSA') {
    return fail('invalid_token', `Unsupported entitlement alg "${String(header.alg)}".`);
  }
  if (header.typ !== undefined && String(header.typ).toUpperCase() !== 'JWT') {
    return fail('invalid_token', `Unsupported entitlement typ "${String(header.typ)}".`);
  }

  const kid = typeof header.kid === 'string' ? header.kid : undefined;
  const candidates = kid
    ? keys.filter((k) => k.kid === kid)
    : keys.length === 1
      ? keys
      : [];
  if (candidates.length === 0) {
    return fail(
      'unknown_signing_key',
      kid
        ? `No signing key published for kid "${kid}".`
        : 'Entitlement token has no kid and multiple signing keys are published.',
    );
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(signatureB64, 'base64url');
  let signatureOk = false;
  for (const jwk of candidates) {
    try {
      const keyObject = createPublicKey({
        key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x },
        format: 'jwk',
      });
      if (cryptoVerify(null, signingInput, keyObject, signature)) {
        signatureOk = true;
        break;
      }
    } catch {
      // Unusable key material — try the next candidate, fail closed below.
    }
  }
  if (!signatureOk) {
    return fail('invalid_token', 'Entitlement token signature verification failed.');
  }

  const productCode = options.productCode || DEFAULT_PRODUCT_CODE;
  if (claims.aud !== undefined) {
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(`stackmate-product:${productCode}`)) {
      return fail(
        'invalid_token',
        `Entitlement token audience does not include stackmate-product:${productCode}.`,
      );
    }
  }
  if (claims.product_code !== undefined && claims.product_code !== productCode) {
    return fail(
      'invalid_token',
      `Entitlement token is for product "${claims.product_code}", not "${productCode}".`,
    );
  }
  if (options.issuer && claims.iss !== undefined && claims.iss !== options.issuer) {
    return fail('invalid_token', `Entitlement token issuer "${claims.iss}" is not trusted.`);
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec) {
    return fail('invalid_token', 'Entitlement token is not yet valid.');
  }
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) {
    return fail('invalid_token', 'Entitlement token has no expiry.');
  }
  const graceUntilSec = toEpochSeconds(claims.grace_until);
  const graceUntil =
    graceUntilSec !== undefined
      ? new Date(graceUntilSec * 1000).toISOString()
      : undefined;
  let inGracePeriod = false;
  if (claims.exp <= nowSec) {
    if (graceUntilSec !== undefined && graceUntilSec > nowSec) {
      inGracePeriod = true;
    } else {
      return { ...fail('expired', 'Entitlement token has expired.'), claims, graceUntil };
    }
  }

  const statusFailure = licenseStatusFailure(claims.license_status);
  if (statusFailure) {
    return { ...fail(statusFailure.code, statusFailure.detail), claims, graceUntil };
  }

  const expectedDomain = normalizeDomain(options.domain);
  const claimedDomain = normalizeDomain(
    claims.domain_normalized || claims.domain || claims.site_url,
  );
  if (expectedDomain && claimedDomain && expectedDomain !== claimedDomain) {
    return {
      ...fail(
        'domain_mismatch',
        `Entitlement token is bound to "${claimedDomain}", not "${expectedDomain}".`,
      ),
      claims,
      graceUntil,
    };
  }

  const features: string[] = [];
  const limits: Record<string, number> = {};
  if (claims.entitlements && typeof claims.entitlements === 'object') {
    // A present entitlements map (even empty = None) is authoritative:
    // mark catalogue_v2 so legacy grandfathering never reopens features.
    features.push('catalogue_v2');
    for (const [key, value] of Object.entries(claims.entitlements)) {
      // StackMate main issues typed values: { value_type, value, ... }
      // (boolean | limit | quota | metered). Legacy/demo tokens use raw
      // boolean/number. Accept both; anything else grants nothing.
      const typed =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as { value_type?: unknown; value?: unknown; unlimited?: unknown })
          : undefined;
      const raw = typed ? typed.value : value;
      if (raw === true) {
        if (!features.includes(key)) features.push(key);
      } else if (typeof raw === 'number' && Number.isFinite(raw)) {
        limits[key] = raw;
      }
    }
  }
  if (
    !(claims.entitlements && typeof claims.entitlements === 'object') &&
    features.length === 0 &&
    Array.isArray(claims.features)
  ) {
    for (const feature of claims.features) {
      if (typeof feature === 'string' && feature && !features.includes(feature)) {
        features.push(feature);
      }
    }
  }
  if (claims.limits && typeof claims.limits === 'object') {
    for (const [key, value] of Object.entries(claims.limits)) {
      if (typeof value === 'number' && Number.isFinite(value)) limits[key] = value;
    }
  }

  return { valid: true, claims, features, limits, inGracePeriod, graceUntil };
}

/** Build the public LicenseInfo shape from a verified entitlement result. */
export function entitlementToLicenseInfo(
  result: EntitlementResult,
  extra: Partial<LicenseInfo> = {},
): LicenseInfo {
  const claims = result.claims;
  const expiry =
    extra.expiry ??
    (typeof claims?.exp === 'number'
      ? new Date(claims.exp * 1000).toISOString()
      : undefined);
  const claimedDomain = normalizeDomain(
    claims?.domain_normalized || claims?.domain || claims?.site_url,
  );
  return {
    valid: result.valid,
    code: result.code,
    detail: result.detail,
    features: result.features,
    limits: result.limits,
    domains: extra.domains ?? (claimedDomain ? [claimedDomain] : undefined),
    expiry,
    licenseNumber: extra.licenseNumber ?? claims?.license_number,
    licenseStatus: extra.licenseStatus ?? claims?.license_status,
    entitlementExpiresAt: extra.entitlementExpiresAt ?? expiry,
    nextValidationAfter: extra.nextValidationAfter,
    graceUntil: extra.graceUntil ?? result.graceUntil,
    inGracePeriod: result.inGracePeriod || undefined,
    plan:
      extra.plan ??
      (claims?.plan
        ? { id: claims.plan, name: claims.plan, planType: '', price: 0 }
        : undefined),
    lastCheckIn: extra.lastCheckIn,
  };
}
