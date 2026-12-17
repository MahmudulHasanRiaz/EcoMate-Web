const {
  LicenseEngine,
  issueDemoEntitlement,
  verifyDemoToken,
  verifyEntitlementToken,
  normalizeDomain,
} = require('../dist/index');

describe('LicenseEngine', () => {
  test('verify returns LicenseInfo with correct structure', async () => {
    const engine = new LicenseEngine();
    // Without apiClient, verify returns engine_unavailable
    const result = await engine.verify('test-key', 'example.com');
    expect(result).toHaveProperty('valid');
    expect(result).toHaveProperty('code');
  });

  test('getLicense returns null before verify', () => {
    const engine = new LicenseEngine();
    expect(engine.getLicense()).toBeNull();
  });

  test('getLicense returns LicenseInfo after verify', async () => {
    const engine = new LicenseEngine();
    await engine.verify('test-key', 'example.com');
    const license = engine.getLicense();
    expect(license).not.toBeNull();
  });

  test('checkIn returns false before verify', () => {
    const engine = new LicenseEngine();
    expect(engine.checkIn()).toBe(false);
  });

  test('canUseFeature checks feature in license', () => {
    const engine = new LicenseEngine();
    const license = { valid: true, features: ['storefront', 'admin_products'] };
    expect(engine.canUseFeature(license, 'storefront')).toBe(true);
    expect(engine.canUseFeature(license, 'admin_products')).toBe(true);
    expect(engine.canUseFeature(license, 'nonexistent')).toBe(false);
  });

  test('canUseFeature wildcard', () => {
    const engine = new LicenseEngine();
    const license = { valid: true, features: ['*'] };
    expect(engine.canUseFeature(license, 'anything')).toBe(true);
  });

  test('admin_tracking is granted by the all-features (*) flag', () => {
    const engine = new LicenseEngine();
    const wildcard = { valid: true, features: ['*'] };
    expect(engine.canUseFeature(wildcard, 'admin_tracking')).toBe(true);
    const explicit = { valid: true, features: ['admin_tracking'] };
    expect(engine.canUseFeature(explicit, 'admin_tracking')).toBe(true);
    const without = { valid: true, features: ['storefront'] };
    expect(engine.canUseFeature(without, 'admin_tracking')).toBe(false);
  });

  test('canUseFeature returns false for invalid license', () => {
    const engine = new LicenseEngine();
    const license = { valid: false };
    expect(engine.canUseFeature(license, 'anything')).toBe(false);
  });
});

// --- StackMate contract -----------------------------------------------------

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/**
 * Fake StackMate server. `demo` supplies the entitlement token + signing key
 * (same claim shape as a real StackMate token); overrides tweak the payload.
 */
function fakeStackMate(demo, overrides = {}) {
  const calls = [];
  const data = () => ({
    valid: true,
    license_number: 'LIC-1001',
    license_status: 'active',
    entitlement_token: demo.token,
    entitlement_expires_at: '2030-01-01T00:00:00.000Z',
    next_validation_after: '2030-01-02T00:00:00.000Z',
    activation: { domain_normalized: 'shop.example.com' },
    ...overrides.data,
  });
  let signingKeyResponses = overrides.signingKeyResponses || null;
  const fetchFn = async (url, init = {}) => {
    calls.push({
      url,
      method: init.method || 'GET',
      headers: init.headers || {},
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    if (url.endsWith('/licenses/signing-keys')) {
      const keys = signingKeyResponses
        ? signingKeyResponses.shift() ?? [demo.publicJwk]
        : [demo.publicJwk];
      return jsonResponse(200, { data: { keys } });
    }
    if (url.endsWith('/licenses/activate')) {
      return overrides.activate
        ? overrides.activate()
        : jsonResponse(200, { data: data() });
    }
    if (url.endsWith('/licenses/validate')) {
      return overrides.validate
        ? overrides.validate()
        : jsonResponse(200, { data: data() });
    }
    if (url.endsWith('/licenses/deactivate')) {
      return jsonResponse(200, { data: { valid: true } });
    }
    return jsonResponse(404, { error: { code: 'not_found' } });
  };
  return { fetchFn, calls };
}

function demoForShop(extra = {}) {
  return issueDemoEntitlement({
    features: ['catalogue_v2', 'storefront', 'admin_products'],
    domain: 'shop.example.com',
    limits: { stores: 3 },
    ...extra,
  });
}

function engineFor(fetchFn, extra = {}) {
  return new LicenseEngine({
    stackmateUrl: 'https://stackmate.example.com/api/v1/',
    productCode: 'ecomate-web',
    environment: 'test',
    installationId: 'install-123',
    fetchFn,
    ...extra,
  });
}

describe('StackMate verify (activate + validate)', () => {
  test('posts the contract body to activate then validate and maps entitlements', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn);

    const result = await engine.verify('LIC-KEY-1', 'shop.example.com', 'api-key-1');

    expect(result.valid).toBe(true);
    expect(result.features).toEqual(
      expect.arrayContaining(['catalogue_v2', 'storefront', 'admin_products']),
    );
    expect(result.limits).toEqual({ stores: 3 });
    expect(result.licenseNumber).toBe('LIC-1001');
    expect(result.licenseStatus).toBe('active');
    expect(result.expiry).toBe('2030-01-01T00:00:00.000Z');
    expect(result.entitlementExpiresAt).toBe('2030-01-01T00:00:00.000Z');
    expect(result.nextValidationAfter).toBe('2030-01-02T00:00:00.000Z');
    expect(result.domains).toEqual(['shop.example.com']);
    expect(engine.getLicense()).toBe(result);
    expect(engine.checkIn()).toBe(true);

    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => c.url)).toEqual([
      'https://stackmate.example.com/api/v1/licenses/activate',
      'https://stackmate.example.com/api/v1/licenses/validate',
    ]);
    for (const post of posts) {
      expect(post.body).toEqual({
        license_key: 'LIC-KEY-1',
        product_code: 'ecomate-web',
        installation_id: 'install-123',
        site_url: 'https://shop.example.com',
        environment: 'test',
      });
      expect(post.headers['X-API-Key']).toBe('api-key-1');
    }
    expect(
      calls.some((c) => c.url.endsWith('/licenses/signing-keys') && c.method === 'GET'),
    ).toBe(true);
  });

  test('keymateUrl is accepted as a legacy alias for stackmateUrl', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo);
    const engine = new LicenseEngine({
      keymateUrl: 'https://stackmate.example.com/api/v1',
      installationId: 'install-123',
      fetchFn,
    });
    const result = await engine.verify('LIC-KEY-1', 'www.shop.example.com');
    expect(result.valid).toBe(true);
  });

  test('origin-only stackmateUrl is normalised to /api/v1', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn, {
      stackmateUrl: 'https://stackmate.example.com',
    });
    const result = await engine.verify('LIC-KEY-1', 'shop.example.com');
    expect(result.valid).toBe(true);
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
      'https://stackmate.example.com/api/v1/licenses/activate',
      'https://stackmate.example.com/api/v1/licenses/validate',
    ]);
  });

  test('entitlements: only boolean true grants a feature, numeric becomes a limit', async () => {
    const demo = issueDemoEntitlement({
      features: ['catalogue_v2'],
      domain: 'shop.example.com',
      limits: { users: 5 },
    });
    // Re-issue shape check through the raw verifier with a mixed map is
    // covered by demo limits; false values are exercised via a hand-built
    // token in the demo suite below.
    const { fetchFn } = fakeStackMate(demo);
    const result = await engineFor(fetchFn).verify('K', 'shop.example.com');
    expect(result.features).toEqual(['catalogue_v2']);
    expect(result.limits).toEqual({ users: 5 });
  });

  test('domain binding: activation domain mismatch fails with domain_mismatch (www stripped)', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo, {
      data: { activation: { domain_normalized: 'other.example.com' } },
    });
    const result = await engineFor(fetchFn).verify('K', 'www.shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('domain_mismatch');
  });

  test('server valid:false passes its code through and skips validate after failed activate', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo, {
      activate: () =>
        jsonResponse(404, {
          data: { valid: false, code: 'not_found', message: 'No such license' },
        }),
    });
    const result = await engineFor(fetchFn).verify('BAD', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('not_found');
    expect(result.detail).toBe('No such license');
    expect(calls.some((c) => c.url.endsWith('/licenses/validate'))).toBe(false);
  });

  test('non-active license_status fails closed', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo, {
      data: { license_status: 'suspended' },
    });
    const result = await engineFor(fetchFn).verify('K', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('validation_failed');
    expect(result.licenseStatus).toBe('suspended');
  });

  test('missing entitlement token fails closed', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo, {
      data: { entitlement_token: undefined },
    });
    const result = await engineFor(fetchFn).verify('K', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('invalid_token');
  });

  test('StackMate 5xx is transient unreachable, not a licence verdict', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo, {
      validate: () => jsonResponse(502, {}),
    });
    const result = await engineFor(fetchFn).verify('K', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('unreachable');
  });

  test('unreachable server reports unreachable', async () => {
    const engine = engineFor(async () => {
      throw new Error('ECONNREFUSED');
    });
    const result = await engine.verify('K', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('unreachable');
  });

  test('signing keys are cached in memory across verifies', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn);
    await engine.verify('K', 'shop.example.com');
    await engine.verify('K', 'shop.example.com');
    const keyCalls = calls.filter((c) => c.url.endsWith('/licenses/signing-keys'));
    expect(keyCalls).toHaveLength(1);
  });

  test('unknown kid forces one signing-keys refresh (key rotation)', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo, {
      signingKeyResponses: [[], [demo.publicJwk]],
    });
    const result = await engineFor(fetchFn).verify('K', 'shop.example.com');
    expect(result.valid).toBe(true);
    const keyCalls = calls.filter((c) => c.url.endsWith('/licenses/signing-keys'));
    expect(keyCalls).toHaveLength(2);
  });
});

describe('validate heartbeat + deactivate', () => {
  test('validate() reuses stored credentials and only calls validate', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn);
    await engine.verify('LIC-KEY-1', 'shop.example.com', 'api-key-1');
    const before = calls.length;

    const result = await engine.validate();
    expect(result.valid).toBe(true);
    const heartbeat = calls.slice(before);
    expect(heartbeat.map((c) => c.url)).toEqual([
      'https://stackmate.example.com/api/v1/licenses/validate',
    ]);
    expect(heartbeat[0].body.license_key).toBe('LIC-KEY-1');
    expect(heartbeat[0].headers['X-API-Key']).toBe('api-key-1');
  });

  test('setInstallationId overrides the machine id on validate', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn);
    engine.setInstallationId('persisted-install-1');
    await engine.validate('KEY-1', 'shop.example.com');
    expect(calls[0].body.installation_id).toBe('persisted-install-1');
    expect(calls[0].url.endsWith('/licenses/validate')).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/licenses/activate'))).toBe(false);
  });

  test('StackMate SCREAMING_SNAKE codes are normalised to lowercase', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo, {
      validate: () =>
        jsonResponse(409, {
          error: { code: 'ACTIVATION_LIMIT_REACHED', message: 'limit' },
        }),
    });
    const result = await engineFor(fetchFn).validate('KEY-1', 'shop.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('activation_limit_reached');
  });

  test('validate() before any verify reports not_verified', async () => {
    const demo = demoForShop();
    const { fetchFn } = fakeStackMate(demo);
    const result = await engineFor(fetchFn).validate();
    expect(result.valid).toBe(false);
    expect(result.code).toBe('not_verified');
  });

  test('deactivate posts to StackMate and clears local state', async () => {
    const demo = demoForShop();
    const { fetchFn, calls } = fakeStackMate(demo);
    const engine = engineFor(fetchFn);
    await engine.verify('LIC-KEY-1', 'shop.example.com');

    await expect(engine.deactivate()).resolves.toBe(true);
    expect(calls.some((c) => c.url.endsWith('/licenses/deactivate'))).toBe(true);
    expect(engine.getLicense()).toBeNull();
    expect(engine.checkIn()).toBe(false);
    const after = await engine.validate();
    expect(after.code).toBe('not_verified');
  });
});

describe('local demo issuer', () => {
  test('issueDemoEntitlement + verifyDemoToken round-trip with catalogue_v2 and limits', () => {
    const demo = demoForShop();
    expect(demo.kid).toBe(demo.publicJwk.kid);
    expect(demo.publicJwk.kty).toBe('OKP');
    expect(demo.publicJwk.crv).toBe('Ed25519');
    expect(demo.licenseKey).toMatch(/^DEMO-/);

    const result = verifyDemoToken(demo.token, demo.publicJwk, 'www.shop.example.com');
    expect(result.valid).toBe(true);
    expect(result.features).toContain('catalogue_v2');
    expect(result.limits).toEqual({ stores: 3 });
    expect(result.licenseStatus).toBe('active');
    expect(result.domains).toEqual(['shop.example.com']);
  });

  test('demo token bound to another domain is rejected', () => {
    const demo = demoForShop();
    const result = verifyDemoToken(demo.token, demo.publicJwk, 'other.example.com');
    expect(result.valid).toBe(false);
    expect(result.code).toBe('domain_mismatch');
  });

  test('expired demo token is rejected; grace period keeps it usable', () => {
    const expired = demoForShop({ expiresInDays: -1 });
    const expiredResult = verifyDemoToken(expired.token, expired.publicJwk, 'shop.example.com');
    expect(expiredResult.valid).toBe(false);
    expect(expiredResult.code).toBe('expired');

    const inGrace = demoForShop({ expiresInDays: -1, graceDays: 7 });
    const graceResult = verifyDemoToken(inGrace.token, inGrace.publicJwk, 'shop.example.com');
    expect(graceResult.valid).toBe(true);
    expect(graceResult.inGracePeriod).toBe(true);
    expect(graceResult.graceUntil).toBeTruthy();
  });

  test('tampered token, wrong key and wrong product audience are rejected', () => {
    const demo = demoForShop();
    const [header, payload, signature] = demo.token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
        entitlements: { catalogue_v2: true, everything: true },
      }),
    ).toString('base64url');
    const tampered = verifyDemoToken(
      `${header}.${tamperedPayload}.${signature}`,
      demo.publicJwk,
      'shop.example.com',
    );
    expect(tampered.valid).toBe(false);
    expect(tampered.code).toBe('invalid_token');

    const other = demoForShop();
    const wrongKey = verifyDemoToken(demo.token, { ...other.publicJwk, kid: demo.kid });
    expect(wrongKey.valid).toBe(false);
    expect(wrongKey.code).toBe('invalid_token');

    const wrongProduct = verifyDemoToken(demo.token, demo.publicJwk, {
      domain: 'shop.example.com',
      productCode: 'another-product',
    });
    expect(wrongProduct.valid).toBe(false);
    expect(wrongProduct.code).toBe('invalid_token');
  });

  test('engine.setEntitlementToken installs a demo token through the same claims path', () => {
    const demo = demoForShop();
    const engine = new LicenseEngine();
    const result = engine.setEntitlementToken(demo.token, demo.publicJwk, 'shop.example.com');
    expect(result.valid).toBe(true);
    expect(engine.canUseFeature(result, 'catalogue_v2')).toBe(true);
    expect(engine.canUseFeature(result, 'not_granted')).toBe(false);
    expect(engine.getLicense()).toBe(result);

    const mismatch = engine.setEntitlementToken(demo.token, demo.publicJwk, 'nope.example.com');
    expect(mismatch.valid).toBe(false);
    expect(mismatch.code).toBe('domain_mismatch');
  });

  test('demo None (no features) is authoritative catalogue_v2 only', () => {
    const demo = issueDemoEntitlement({ features: [], domain: 'shop.example.com' });
    const result = verifyDemoToken(demo.token, demo.publicJwk, 'shop.example.com');
    expect(result.valid).toBe(true);
    expect(result.features).toEqual(['catalogue_v2']);
  });

  test('mixed entitlements map: false excluded, numeric is a limit', () => {
    const crypto = require('crypto');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const kid = 'test-kid';
    const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA' };
    const now = Math.floor(Date.now() / 1000);
    const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const signingInput = `${b64({ alg: 'EdDSA', typ: 'JWT', kid })}.${b64({
      iss: 'https://stackmate.example.com',
      aud: ['stackmate-product:ecomate-web'],
      iat: now,
      nbf: now - 10,
      exp: now + 3600,
      license_status: 'active',
      entitlements: { catalogue_v2: true, storefront: false, stores: 2 },
      grace_until: new Date((now + 7200) * 1000).toISOString(),
    })}`;
    const token = `${signingInput}.${crypto
      .sign(null, Buffer.from(signingInput), privateKey)
      .toString('base64url')}`;

    const result = verifyEntitlementToken(token, [publicJwk], {
      productCode: 'ecomate-web',
      issuer: 'https://stackmate.example.com',
    });
    expect(result.valid).toBe(true);
    expect(result.features).toEqual(['catalogue_v2']);
    expect(result.limits).toEqual({ stores: 2 });

    const wrongIssuer = verifyEntitlementToken(token, [publicJwk], {
      productCode: 'ecomate-web',
      issuer: 'https://evil.example.com',
    });
    expect(wrongIssuer.valid).toBe(false);
    expect(wrongIssuer.code).toBe('invalid_token');
  });

  test('StackMate typed entitlements: {value_type,value} unlocks features', () => {
    const crypto = require('crypto');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const kid = 'sm-kid';
    const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA' };
    const now = Math.floor(Date.now() / 1000);
    const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const signingInput = `${b64({ alg: 'EdDSA', typ: 'JWT', kid })}.${b64({
      iss: 'https://sm.commercians.com',
      aud: 'stackmate-product:ecomate-web',
      sub: 'LIC-1', iat: now, nbf: now, exp: now + 3600, jti: 'ent_1',
      entitlement_version: 1, product_code: 'ecomate-web',
      license_status: 'active', grace_until: null,
      activation_usage: { active_count: 1, activation_limit: 1 },
      entitlements: {
        admin_inbox: { value_type: 'boolean', value: true },
        admin_stores: { value_type: 'boolean', value: false },
        stores: { value_type: 'limit', value: 3 },
        seats: { value_type: 'quota', value: null, unlimited: true },
      },
    })}`;
    const token = `${signingInput}.${crypto.sign(null, Buffer.from(signingInput), privateKey).toString('base64url')}`;
    const result = verifyEntitlementToken(token, [publicJwk], { productCode: 'ecomate-web' });
    expect(result.valid).toBe(true);
    expect(result.features).toEqual(['catalogue_v2', 'admin_inbox']);
    expect(result.limits).toEqual({ stores: 3 });
  });

  test('normalizeDomain strips scheme, port, path and www', () => {
    expect(normalizeDomain('https://www.Shop.Example.com:8443/path')).toBe('shop.example.com');
    expect(normalizeDomain('www.shop.example.com')).toBe('shop.example.com');
    expect(normalizeDomain('shop.example.com.')).toBe('shop.example.com');
    expect(normalizeDomain('')).toBeUndefined();
    expect(normalizeDomain(undefined)).toBeUndefined();
  });
});
