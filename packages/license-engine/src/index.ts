export { LicenseEngine } from './license-engine';
export { ApiClient } from './api-client';
export type { ApiClientOptions, StackMateResponse } from './api-client';
export {
  DEFAULT_PRODUCT_CODE,
  entitlementToLicenseInfo,
  licenseStatusFailure,
  normalizeDomain,
  siteUrlFor,
  verifyEntitlementToken,
} from './entitlement';
export type {
  EntitlementResult,
  EntitlementVerifyOptions,
} from './entitlement';
export { DEMO_ISSUER, issueDemoEntitlement, verifyDemoToken } from './demo';
export type { VerifyDemoTokenOptions } from './demo';
export type {
  DemoEntitlement,
  DemoEntitlementOptions,
  EntitlementClaims,
  LicenseEngineOptions,
  LicenseInfo,
  LicensePayload,
  LicensePlan,
  LimitResult,
  SigningKeyJwk,
  StackMateLicenseData,
} from './types';
export type { CacheStore } from './cache';
