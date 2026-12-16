import { resolveTrustedOrigins } from './trusted-origins';

describe('resolveTrustedOrigins', () => {
  it('trusts admin/pos/storefront surfaces derived from CLIENT_DOMAIN', () => {
    const origins = resolveTrustedOrigins({
      NODE_ENV: 'production',
      CLIENT_DOMAIN: 'demo.example.com',
      BETTER_AUTH_URL: 'https://demo.example.com',
      CORS_ORIGIN: 'https://demo.example.com',
    });
    expect(origins).toContain('https://demo.example.com');
    expect(origins).toContain('https://admin.demo.example.com');
    expect(origins).toContain('https://pos.demo.example.com');
    expect(origins).toContain('https://www.demo.example.com');
    expect(origins).not.toContain('http://localhost:3000');
  });

  it('derives surfaces from configured URLs when CLIENT_DOMAIN is unset', () => {
    const origins = resolveTrustedOrigins({
      NODE_ENV: 'production',
      APP_URL: 'https://www.shop.example.bd/some/path',
    });
    expect(origins).toContain('https://www.shop.example.bd');
    expect(origins).toContain('https://shop.example.bd');
    expect(origins).toContain('https://admin.shop.example.bd');
    expect(origins).toContain('https://pos.shop.example.bd');
  });

  it('honours explicit allowlists and normalises to origins', () => {
    const origins = resolveTrustedOrigins({
      NODE_ENV: 'production',
      BETTER_AUTH_TRUSTED_ORIGINS:
        'https://admin.custom.example, https://pos.custom.example/login',
      CORS_ORIGIN: 'https://store.custom.example',
    });
    expect(origins).toContain('https://admin.custom.example');
    expect(origins).toContain('https://pos.custom.example');
    expect(origins).toContain('https://store.custom.example');
  });

  it('ignores malformed values instead of crashing auth boot', () => {
    const origins = resolveTrustedOrigins({
      NODE_ENV: 'production',
      CLIENT_DOMAIN: 'https://client.example.com/',
      BETTER_AUTH_URL: 'not a url',
      CORS_ORIGIN: '::bad::,https://ok.example.com',
    });
    expect(origins).toContain('https://admin.client.example.com');
    expect(origins).toContain('https://ok.example.com');
  });

  it('does not derive admin.admin when the host is already the admin surface', () => {
    const origins = resolveTrustedOrigins({
      NODE_ENV: 'production',
      BETTER_AUTH_URL: 'https://admin.client.example.com',
    });
    expect(origins).toContain('https://admin.client.example.com');
    expect(origins).not.toContain('https://admin.admin.client.example.com');
  });

  it('adds localhost dev origins only outside production', () => {
    expect(resolveTrustedOrigins({})).toContain('http://localhost:5173');
    expect(
      resolveTrustedOrigins({ NODE_ENV: 'production' }),
    ).not.toContain('http://localhost:5173');
  });
});
