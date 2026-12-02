import { describe, it, expect } from 'vitest';
import configFactory from '../next.config';

describe('next.config stock freshness cache policy', () => {
  it('does not reuse client-router segments for stock-bearing pages', async () => {
    const config = await configFactory('phase-production-server');
    // static: 30 is the minimum Next 16.4 accepts for staleTimes.
    expect(config.experimental?.staleTimes).toEqual({ dynamic: 0, static: 30 });
  });

  it('stock-bearing HTML revalidates immediately while private routes stay no-store', async () => {
    const config = await configFactory('phase-production-server');
    const headers = await config.headers!();
    const cacheControlFor = (source: string) =>
      headers
        .find((rule) => rule.source === source)
        ?.headers.find((header) => header.key === 'Cache-Control')?.value;

    for (const source of [
      '/',
      '/products/:path*',
      '/products/:slug',
      '/category/:path*',
      '/brand/:path*',
      '/combos/:path*',
    ]) {
      const value = cacheControlFor(source);
      expect(value, source).toContain('s-maxage=0');
      expect(value, source).toContain('stale-while-revalidate=0');
      expect(value, source).toContain('must-revalidate');
    }

    for (const source of [
      '/cart/:path*',
      '/checkout/:path*',
      '/account/:path*',
      '/wishlist/:path*',
      '/orders/:path*',
    ]) {
      expect(cacheControlFor(source), source).toBe('private, no-store');
    }
  });
});
