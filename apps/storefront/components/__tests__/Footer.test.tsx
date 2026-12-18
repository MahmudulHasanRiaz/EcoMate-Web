import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { render, screen, act } from '@testing-library/react';
import type { StorefrontConfig } from '@/lib/api/storefront-config';
import Footer from '../Footer';

// P5: Footer is a Server Component taking config as a prop; the platform
// behaviour under test now lives in the FooterAppLinks client island, which
// Footer renders — the assertions below are unchanged.
vi.mock('../EcoMateAttribution', () => ({
  default: () => <span>attribution</span>,
}));

const CONFIG = {
  store: { name: 'Test Store', phone: '01700000000' },
  social: {},
  footer: {},
  menu: {},
  // App-download row is licence-gated (mobile_distribution) — the
  // hydration tests below exercise the licensed surface.
  licenseFeatures: ['mobile_distribution'],
} as unknown as StorefrontConfig;

const setUserAgent = (ua: string) => {
  Object.defineProperty(window.navigator, 'userAgent', {
    value: ua,
    configurable: true,
  });
};

/**
 * The mobile-download row used to resolve navigator.userAgent while rendering.
 * The server has no navigator, so it emitted the "open on your phone" hint
 * while an Android phone emitted a Google Play anchor on its first render.
 * React discarded the server tree and Next.js surfaced the mismatch as a
 * hydration overlay. These tests pin the fix: the very first client render must
 * match the server's HTML exactly, and the platform-specific link may only
 * appear afterwards.
 */
describe('Footer hydration safety', () => {
  const ANDROID_UA =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36';
  const originalUA = window.navigator.userAgent;

  beforeEach(() => {
    setUserAgent(ANDROID_UA);
  });

  afterEach(() => {
    setUserAgent(originalUA);
  });

  const renderFooter = () => render(<Footer config={CONFIG} />);
  it('reserves bottom-nav clearance on mobile', () => {
    const { container } = renderFooter();
    expect(container.querySelector('footer')?.className).toContain('pb-[calc(6rem+env(safe-area-inset-bottom))]');
  });

  it('server renders no platform-specific store link', () => {
    const html = renderToString(<Footer config={CONFIG} />);

    expect(html).not.toContain('/mobile-download/storefront/android');
    expect(html).not.toContain('/mobile-download/storefront/ios');
    // The placeholder both sides render identically before mount.
    expect(html).toContain('Open on your phone to install the app');
  });

  it('never reads the user agent during render', () => {
    // The bug is a render-time branch on navigator, not a wrong value. So the
    // read itself is trapped: if the component touches navigator while
    // rendering, this throws and the test fails, whatever the user agent says.
    // The effect is excluded by construction — it does not run under
    // renderToString, which is exactly the boundary being asserted.
    const realNavigator = window.navigator;
    Object.defineProperty(window, 'navigator', {
      value: new Proxy(
        {},
        {
          get() {
            throw new Error('navigator read during render');
          },
        },
      ),
      configurable: true,
    });

    try {
      expect(() => renderToString(<Footer config={CONFIG} />)).not.toThrow();
    } finally {
      Object.defineProperty(window, 'navigator', {
        value: realNavigator,
        configurable: true,
      });
    }
  });

  it('renders the Android store link, not the desktop hint, after mount', async () => {
    renderFooter();
    await act(async () => {});

    expect(screen.getByText('Get it on')).toBeTruthy();
    const link = screen.getByText('Get it on').closest('a');
    expect(link?.getAttribute('href')).toContain('/mobile-download/storefront/android');
    // The placeholder is replaced, so it cannot be left behind as a duplicate.
    expect(screen.queryByText('Open on your phone to install the app')).toBeNull();
  });

  it('keeps the generic hint on desktop', async () => {
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120 Safari/537.36');
    renderFooter();

    await act(async () => {});
    expect(screen.getByText('Open on your phone to install the app')).toBeTruthy();
    expect(screen.queryByText('Get it on')).toBeNull();
  });

  it('links the iOS store after mount on an iPhone', async () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    renderFooter();

    await act(async () => {});
    const link = screen.getByText('Get it on').closest('a');
    expect(link?.getAttribute('href')).toContain('/mobile-download/storefront/ios');
  });

  it('prefers an admin-configured store URL over the platform fallback', async () => {
    const config = {
      ...CONFIG,
      playStoreUrl: 'https://play.google.com/store/apps/details?id=ecomate',
    } as unknown as StorefrontConfig;

    render(<Footer config={config} />);

    // Configured explicitly, so it renders on the server too — no divergence.
    expect(screen.getByText('Download on')).toBeTruthy();

    await act(async () => {});
    expect(screen.getByText('Download on')).toBeTruthy();
    expect(screen.queryByText('Get it on')).toBeNull();
  });
});

describe('Footer app-download licence gate', () => {
  it('hides the app-download row without mobile_distribution', () => {
    const config = { ...CONFIG, licenseFeatures: [] } as unknown as StorefrontConfig;
    const html = renderToString(<Footer config={config} />);
    expect(html).not.toContain('Open on your phone to install the app');
    expect(html).not.toContain('/mobile-download/storefront/');
  });
});

describe('Tenant-configured footer groups', () => {
  const withFooter = (footer: unknown) =>
    ({ ...CONFIG, menu: { footer } }) as unknown as StorefrontConfig;

  it('renders only configured groups/items with resolved URLs', () => {
    const html = renderToString(
      <Footer
        config={withFooter({
          version: 1,
          configured: true,
          groups: [
            {
              id: 'g1',
              title: 'Our Shop',
              items: [
                { id: 'i1', type: 'category', label: 'Clothing', url: '/category/clothing' },
                { id: 'i2', type: 'brand', label: 'Acme', url: '/brand/acme' },
              ],
            },
          ],
          columns: [],
        })}
      />,
    );
    expect(html).toContain('Our Shop');
    expect(html).toContain('/category/clothing');
    expect(html).toContain('/brand/acme');
    expect(html).not.toContain('Shop By');
    expect(html).not.toContain('iPhone');
  });

  it('configured-empty footer stays empty — no default merge', () => {
    const html = renderToString(
      <Footer config={withFooter({ version: 1, configured: true, groups: [], columns: [] })} />,
    );
    expect(html).not.toContain('Information');
    expect(html).not.toContain('Shop By');
    expect(html).not.toContain('Consumer Policy');
    expect(html).not.toContain('Samsung');
  });

  it('hides empty groups', () => {
    const html = renderToString(
      <Footer
        config={withFooter({
          version: 1,
          configured: true,
          groups: [{ id: 'g1', title: 'Empty Group', items: [] }],
          columns: [],
        })}
      />,
    );
    expect(html).not.toContain('Empty Group');
  });
});

describe('Footer tracking licence gate', () => {
  const cfg=(features:string[])=>({...CONFIG,licenseFeatures:features,menu:{footer:{groups:[
    {id:'g1',title:'Help',items:[{id:'i1',label:'Order Tracking',url:'/orders'},{id:'i2',label:'Support',url:'/support'},{id:'i3',label:'Track page',url:'/pages/track-order'}]},
    {id:'g2',title:'TrackingOnly',items:[{id:'i4',label:'Track',url:'/orders/ORD-1'}]},
  ],columns:[]}}}) as unknown as StorefrontConfig;
  it('hides /orders links and empty group without storefront_order_tracking',()=>{
    const html=renderToString(<Footer config={cfg([])} />);
    expect(html).not.toContain('Order Tracking'); expect(html).not.toContain('TrackingOnly');
    expect(html).not.toContain('href="/orders'); expect(html).toContain('Support'); expect(html).toContain('/pages/track-order');
    // A different licence key must not unlock tracking (wrong-key regression).
    expect(renderToString(<Footer config={cfg(['admin_cms_pages'])} />)).not.toContain('Order Tracking');
  });
  it('shows tracking when licensed or wildcard',()=>{
    expect(renderToString(<Footer config={cfg(['storefront_order_tracking'])} />)).toContain('Order Tracking');
    expect(renderToString(<Footer config={cfg(['*'])} />)).toContain('Order Tracking');
  });
});
