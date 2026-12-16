import { generateKeyPairSync, randomBytes, randomUUID, sign as cryptoSign } from 'crypto';
import {
  DEFAULT_PRODUCT_CODE,
  entitlementToLicenseInfo,
  normalizeDomain,
  verifyEntitlementToken,
} from './entitlement';
import type {
  DemoEntitlement,
  DemoEntitlementOptions,
  LicenseInfo,
  SigningKeyJwk,
} from './types';

export const DEMO_ISSUER = 'stackmate-demo';

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

/**
 * Local demo issuer: mints a self-signed Ed25519 entitlement token with the
 * same claim shape StackMate issues, so demo/offline installs can run the
 * exact verification path (`verifyDemoToken` / `engine.setEntitlementToken`)
 * without a StackMate server. The private key is discarded; only the token
 * and its public JWK leave this function.
 */
export function issueDemoEntitlement(
  options: DemoEntitlementOptions,
): DemoEntitlement {
  const productCode = options.productCode || DEFAULT_PRODUCT_CODE;
  const expiresInDays = options.expiresInDays ?? 30;
  const graceDays = options.graceDays ?? 0;
  const kid = randomUUID();
  const licenseKey = `DEMO-${randomBytes(9).toString('hex').toUpperCase()}`;
  const licenseNumber = options.licenseNumber || licenseKey;

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const exported = publicKey.export({ format: 'jwk' });
  const publicJwk: SigningKeyJwk = {
    ...exported,
    kid,
    alg: 'EdDSA',
    use: 'sig',
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.round(expiresInDays * 24 * 60 * 60);
  const entitlements: Record<string, boolean> = {};
  for (const feature of options.features) entitlements[feature] = true;
  // Explicit/authoritative licence: absence means closed, no grandfathering.
  entitlements['catalogue_v2'] = true;

  const header = base64UrlJson({ alg: 'EdDSA', typ: 'JWT', kid });
  const payload = base64UrlJson({
    iss: DEMO_ISSUER,
    aud: `stackmate-product:${productCode}`,
    sub: licenseNumber,
    iat: nowSec,
    nbf: nowSec,
    exp,
    license_number: licenseNumber,
    license_status: 'active',
    product_code: productCode,
    plan: 'demo',
    entitlements,
    limits: options.limits ?? {},
    domain_normalized: normalizeDomain(options.domain),
    grace_until: exp + Math.round(graceDays * 24 * 60 * 60),
  });
  const signingInput = `${header}.${payload}`;
  const signature = cryptoSign(
    null,
    Buffer.from(signingInput, 'utf8'),
    privateKey,
  ).toString('base64url');

  return { token: `${signingInput}.${signature}`, publicJwk, kid, licenseKey };
}

export interface VerifyDemoTokenOptions {
  domain?: string;
  productCode?: string;
  issuer?: string;
}

/**
 * Verify a demo entitlement token against its public JWK through the same
 * claims path as a StackMate-issued token. `domainOrOptions` may be a plain
 * expected domain string or an options object.
 */
export function verifyDemoToken(
  token: string,
  publicJwk: SigningKeyJwk,
  domainOrOptions?: string | VerifyDemoTokenOptions,
): LicenseInfo {
  const options: VerifyDemoTokenOptions =
    typeof domainOrOptions === 'string'
      ? { domain: domainOrOptions }
      : domainOrOptions ?? {};
  const result = verifyEntitlementToken(token, [publicJwk], {
    domain: options.domain,
    productCode: options.productCode,
    issuer: options.issuer,
  });
  return entitlementToLicenseInfo(result);
}
