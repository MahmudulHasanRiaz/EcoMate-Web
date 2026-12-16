export interface LicensePlan {
  id: string;
  name: string;
  planType: string;
  price: number;
}

export interface LicenseInfo {
  valid: boolean;
  code?: string;
  detail?: string;
  plan?: LicensePlan;
  features?: string[];
  limits?: Record<string, number>;
  domains?: string[];
  expiry?: string;
  lastCheckIn?: string;
  /** StackMate license number, when the server / token provides one. */
  licenseNumber?: string;
  /** Effective license status (e.g. `active`, `suspended`, `expired`). */
  licenseStatus?: string;
  /** ISO timestamp the entitlement token expires at. */
  entitlementExpiresAt?: string;
  /** ISO timestamp after which the client should re-validate (heartbeat). */
  nextValidationAfter?: string;
  /** ISO timestamp the offline grace period ends, when provided. */
  graceUntil?: string;
  /** True when the token is past `exp` but still inside its grace period. */
  inGracePeriod?: boolean;
}

/** Legacy HS256 licence payload (pre-StackMate `setLicense` path). */
export interface LicensePayload {
  clientId: string;
  plan: string;
  features: string[];
  domains?: string[];
  limits?: Record<string, number>;
  exp?: number;
  iat?: number;
  machineId?: string;
}

export interface LimitResult {
  ok: boolean;
  allowed: number;
  current: number;
  remaining: number;
}

/** Ed25519 public key as published by `GET {base}/licenses/signing-keys`. */
export interface SigningKeyJwk {
  kty?: string;
  crv?: string;
  x?: string;
  kid?: string;
  alg?: string;
  use?: string;
  [field: string]: unknown;
}

/**
 * Claims carried by a StackMate entitlement JWT (EdDSA / Ed25519).
 * Only the claims the client checks are typed; unknown claims pass through.
 */
export interface EntitlementClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  iat?: number;
  nbf?: number;
  exp?: number;
  license_number?: string;
  license_status?: string;
  product_code?: string;
  /** Feature key -> granted; numeric values are treated as limits. */
  entitlements?: Record<string, boolean | number>;
  /** Explicit feature list (fallback when no entitlements map is present). */
  features?: string[];
  limits?: Record<string, number>;
  plan?: string;
  domain_normalized?: string;
  domain?: string;
  site_url?: string;
  /** Epoch seconds or ISO timestamp; token stays usable until then past exp. */
  grace_until?: number | string;
  [claim: string]: unknown;
}

/** `data` object of the StackMate activate / validate responses. */
export interface StackMateLicenseData {
  valid?: boolean;
  code?: string;
  error_code?: string;
  message?: string;
  detail?: string;
  license_number?: string;
  license_status?: string;
  entitlement_token?: string;
  entitlement_expires_at?: string;
  next_validation_after?: string;
  activation?: {
    domain_normalized?: string;
    [field: string]: unknown;
  };
  [field: string]: unknown;
}

export interface LicenseEngineOptions {
  /** StackMate API base URL, e.g. `https://stackmate.example.com/api/v1`. */
  stackmateUrl?: string;
  /** Legacy alias for `stackmateUrl` (pre-StackMate KeyMate base URL). */
  keymateUrl?: string;
  /** Product code sent as `product_code`; also pins the token audience. */
  productCode?: string;
  apiKey?: string;
  /** Sent as `environment`; defaults to `NODE_ENV` or `production`. */
  environment?: string;
  /** Sent as `installation_id`; defaults to the persisted machine id. */
  installationId?: string;
  /** Expected `iss` claim; when set, a present-but-different iss is rejected. */
  issuer?: string;
  offlineGraceMs?: number;
  /** How long fetched signing keys stay cached in memory (default 1h). */
  signingKeysCacheTtlMs?: number;
  requestTimeoutMs?: number;
  /** Injectable fetch (tests / custom agents); defaults to global fetch. */
  fetchFn?: typeof fetch;
}

export interface DemoEntitlementOptions {
  features: string[];
  domain?: string;
  productCode?: string;
  expiresInDays?: number;
  limits?: Record<string, number>;
  /** Extra days the token stays usable past expiry (default 0). */
  graceDays?: number;
  licenseNumber?: string;
}

export interface DemoEntitlement {
  token: string;
  publicJwk: SigningKeyJwk;
  kid: string;
  licenseKey: string;
}
