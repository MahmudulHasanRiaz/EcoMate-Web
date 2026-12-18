import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StorefrontConfigProvider } from '@/context/StorefrontConfigContext';
import { AuthProvider } from '@/context/AuthContext';
import { CartProvider } from '@/context/CartContext';
import { WishlistProvider } from '@/context/WishlistContext';
import type { StorefrontConfig } from '@/lib/api/storefront-config';
import ProductCard from '../ProductCard';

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

const CONFIG = {
  currency: { code: 'BDT', symbol: '৳' },
  delivery: { charge: 0, freeDeliveryMin: 0 },
  features: {},
  order: { whatsapp: '', callNumber: '' },
  social: { whatsapp: '' },
  store: { phone: '' },
  licenseFeatures: [],
} as unknown as StorefrontConfig;

const saleProduct = {
  id: 'p1',
  name: 'Elegant Embroidered Panjabi (EEP-5)',
  slug: 'eep-5',
  price: 1590,
  originalPrice: 2150,
  saveAmount: 560,
  image: '/a.jpg',
  images: ['/a.jpg'],
  type: 'simple',
  stock: 10,
  availabilityMode: 'MANAGED_STOCK',
} as any;

function renderCard(product: any = saleProduct) {
  return render(
    <StorefrontConfigProvider initialConfig={CONFIG}>
      <AuthProvider>
        <CartProvider>
          <WishlistProvider>
            <ProductCard product={product} />
          </WishlistProvider>
        </CartProvider>
      </AuthProvider>
    </StorefrontConfigProvider>,
  );
}

describe('ProductCard mockup style', () => {
  it('shows title, price + strike + Save badge + ADD TO CART', () => {
    renderCard();
    expect(screen.getByText('Elegant Embroidered Panjabi (EEP-5)')).toBeDefined();
    expect(screen.getByText(/Save 26%/)).toBeDefined();
    expect(screen.getByText('ADD TO CART')).toBeDefined();
  });

  it('shows Out of Stock state instead of CTA when unavailable', () => {
    renderCard({ ...saleProduct, stock: 0 });
    expect(screen.getAllByText('Out of Stock').length).toBeGreaterThan(0);
    expect(screen.queryByText('ADD TO CART')).toBeNull();
    // 299px card: OOS pill stacks below the wishlist button so it can
    // never overlap/clip the Save badge at the top-right.
    const pill = screen.getAllByText('Out of Stock')[0];
    expect(pill.parentElement?.className).toContain('top-[3.25rem]');
    expect(screen.getByText(/Save 26%/).className).toContain('truncate');
    // Narrow-card badge sizing: fits clear of the wishlist button.
    expect(screen.getByText(/Save 26%/).className).toContain('text-[9px]');
    expect(screen.getByText(/Save 26%/).className).toContain('max-w-[calc(100%-3.25rem)]');
  });
});
