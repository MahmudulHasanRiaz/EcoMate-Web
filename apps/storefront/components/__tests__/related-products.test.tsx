import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { StorefrontConfigProvider } from '@/context/StorefrontConfigContext';
import { AuthProvider } from '@/context/AuthContext';
import { CartProvider } from '@/context/CartContext';
import { WishlistProvider } from '@/context/WishlistContext';
import type { StorefrontConfig } from '@/lib/api/storefront-config';
import apiClient from '@/lib/api-client';
import RelatedProducts from '../RelatedProducts';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/auth', () => ({
  getMe: vi.fn().mockResolvedValue(null),
  login: vi.fn().mockResolvedValue({ user: null, twoFactorRequired: false }),
  register: vi.fn().mockResolvedValue({ user: null, twoFactorRequired: false }),
  sendEmailOtp: vi.fn().mockResolvedValue(undefined),
  loginWithEmailOtp: vi.fn().mockResolvedValue({ user: null, twoFactorRequired: false }),
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  loginWithPhoneOtp: vi.fn().mockResolvedValue({ user: null, twoFactorRequired: false }),
  verifyTwoFactor: vi.fn().mockResolvedValue(null),
  changePassword: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  updateProfile: vi.fn().mockResolvedValue(null),
  getEnabledProviders: vi.fn().mockResolvedValue([]),
  getLoginMethods: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/api-client', () => ({ default: { get: vi.fn() } }));

const mockedGet = vi.mocked(apiClient.get);

const CONFIG = {
  currency: { code: 'BDT', symbol: '৳' },
  delivery: { charge: 0, freeDeliveryMin: 0 },
  features: {},
  order: { whatsapp: '', callNumber: '' },
  social: { whatsapp: '' },
  store: { phone: '' },
  licenseFeatures: [],
} as unknown as StorefrontConfig;

const baseProduct = {
  id: 'p0',
  name: 'Base Panjabi',
  slug: 'base',
  price: 1000,
  image: '/base.jpg',
  images: ['/base.jpg'],
  type: 'simple',
  stock: 5,
  category: 'Panjabi',
  categorySlug: 'panjabi',
  tags: ['cotton'],
} as any;

const initialItems = [
  { ...baseProduct, id: 'r1', slug: 'r1', name: 'SSR Related One' },
  { ...baseProduct, id: 'r2', slug: 'r2', name: 'SSR Related Two' },
];

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <AuthProvider>
      <CartProvider>
        <WishlistProvider>
          <StorefrontConfigProvider initialConfig={CONFIG}>{ui}</StorefrontConfigProvider>
        </WishlistProvider>
      </CartProvider>
    </AuthProvider>,
  );
}

describe('RelatedProducts initialItems (P0/P1-7)', () => {
  // StorefrontConfigProvider re-checks /license/status once on mount
  // (licence self-heal, no manual purge). That provider call is not a
  // RelatedProducts fetch, so route it separately and count only the
  // component's own calls.
  const relatedCalls = () =>
    mockedGet.mock.calls.filter(([url]) => url !== '/license/status');
  const licenseCalls = () =>
    mockedGet.mock.calls.filter(([url]) => url === '/license/status');

  it('renders SSR-provided items without a client fetch (zero browser /api calls)', async () => {
    mockedGet.mockClear();
    mockedGet.mockImplementation(async (url: string) => {
      if (url === '/license/status') return { data: { features: [] } } as any;
      throw new Error(`unexpected fetch: ${url}`);
    });
    renderWithProviders(<RelatedProducts product={baseProduct} initialItems={initialItems} />);

    // P2 DOM dedupe: one responsive container renders each item ONCE
    // (pre-P2 a mobile carousel AND a desktop grid both rendered them).
    expect(screen.getAllByText('SSR Related One')).toHaveLength(1);
    expect(screen.getAllByText('SSR Related Two')).toHaveLength(1);
    await waitFor(() => expect(licenseCalls()).toHaveLength(1));
    expect(relatedCalls()).toHaveLength(0);
  });

  it('falls back to client fetch when no initialItems are provided', async () => {
    mockedGet.mockClear();
    mockedGet.mockImplementation(async (url: string) => {
      if (url === '/license/status') return { data: { features: [] } } as any;
      return {
        data: { data: [{ ...baseProduct, id: 'c1', slug: 'c1', name: 'Client Related' }] },
      } as any;
    });
    renderWithProviders(<RelatedProducts product={baseProduct} />);

    await waitFor(() => expect(screen.getAllByText('Client Related')).toHaveLength(1));
    expect(relatedCalls()).toHaveLength(1);
    expect(licenseCalls()).toHaveLength(1);
  });
});
