import {
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  createPublicKey,
} from 'crypto';

/**
 * Local demo entitlement — fallback used only when the StackMate
 * license-engine does not export issueDemoEntitlement/setEntitlementToken,
 * and only reachable when LICENSE_DEMO_MODE=true.
 *
 * An ephemeral Ed25519 keypair signs a compact JWS-style token; the private
 * key is discarded, only the public JWK is stored (in licenseInfo) so boot
 * can re-verify the token offline with no network call. This is a demo
 * convenience, never a substitute for a StackMate-issued licence: anyone
 * who can write the LicenseActivation row could mint one, which is exactly
 * why the endpoint is hard-gated behind LICENSE_DEMO_MODE.
 */

export interface DemoEntitlementPayload {
  demo: true;
  productCode: string;
  features: string[];
  domains: string[];
  plan: string;
  iat: number;
  exp: number;
}

export interface IssuedDemoEntitlement {
  token: string;
  publicJwk: Record<string, any>;
  payload: DemoEntitlementPayload;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function issueLocalDemoEntitlement(opts: {
  features: string[];
  domain?: string;
  days: number;
  productCode: string;
}): IssuedDemoEntitlement {
  const now = Math.floor(Date.now() / 1000);
  const payload: DemoEntitlementPayload = {
    demo: true,
    productCode: opts.productCode,
    features: opts.features,
    domains: opts.domain ? [opts.domain] : [],
    plan: 'demo',
    iat: now,
    exp: now + Math.max(1, Math.floor(opts.days)) * 24 * 60 * 60,
  };
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const header = b64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const signature = cryptoSign(
    null,
    Buffer.from(`${header}.${body}`),
    privateKey,
  );
  const token = `${header}.${body}.${b64url(signature)}`;
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<
    string,
    any
  >;
  return { token, publicJwk, payload };
}

/**
 * Verify a locally issued demo token against its stored public JWK.
 * Returns a LicenseInfo-shaped object, or null when the token is not a
 * local demo token / signature or expiry check fails.
 */
export function verifyLocalDemoEntitlement(
  token: string,
  publicJwk: any,
): any | null {
  try {
    if (!token || !publicJwk) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const key = createPublicKey({ key: publicJwk, format: 'jwk' });
    const ok = cryptoVerify(
      null,
      Buffer.from(`${header}.${body}`),
      key,
      Buffer.from(signature, 'base64url'),
    );
    if (!ok) return null;
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as DemoEntitlementPayload;
    if (!payload?.demo || !Array.isArray(payload.features)) return null;
    const expiry = payload.exp
      ? new Date(payload.exp * 1000).toISOString()
      : undefined;
    const expired = payload.exp ? payload.exp * 1000 <= Date.now() : false;
    return {
      valid: !expired,
      code: expired ? 'expired' : undefined,
      demo: true,
      licenseStatus: 'demo',
      features: payload.features,
      domains: payload.domains ?? [],
      expiry,
      plan: { id: 'demo', name: 'Demo', planType: 'demo', price: 0 },
    };
  } catch {
    return null;
  }
}
