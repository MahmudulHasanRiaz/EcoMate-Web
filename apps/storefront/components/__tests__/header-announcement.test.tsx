import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { StorefrontConfigProvider } from '@/context/StorefrontConfigContext';
import { AuthProvider } from '@/context/AuthContext';
import { CartProvider, useCart } from '@/context/CartContext';
import { WishlistProvider } from '@/context/WishlistContext';
import type { StorefrontConfig } from '@/lib/api/storefront-config';
import Header from '../Header';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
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
  delivery: { charge: 60, freeDeliveryMin: 3000 },
  features: {},
  menu: { header: { items: [] }, mobile: { items: [] }, footer: { columns: [] } },
  order: { whatsapp: '', callNumber: '' },
  social: { whatsapp: '' },
  store: { name: 'EcoMate', phone: '' },
  licenseFeatures: [],
} as unknown as StorefrontConfig;

function AddToCartButton() {
  const { addToCart } = useCart();
  return (
    <button
      onClick={() =>
        addToCart({ id: 'p1', name: 'Test', price: 100, quantity: 1 } as any)
      }
    >
      add-item
    </button>
  );
}

function renderHeader(config: any = CONFIG) {
  return render(
    <StorefrontConfigProvider initialConfig={config as StorefrontConfig}>
      <AuthProvider>
        <CartProvider>
          <WishlistProvider>
            <Header />
            <AddToCartButton />
          </WishlistProvider>
        </CartProvider>
      </AuthProvider>
    </StorefrontConfigProvider>,
  );
}

describe('Header announcement bar', () => {
  it('shows free-delivery threshold + COD text from config', () => {
    renderHeader();
    expect(screen.getByText(/Free delivery over ৳3,000/)).toBeDefined();
    expect(screen.getByText(/Cash on Delivery across Bangladesh/)).toBeDefined();
  });

  it('omits the threshold when freeDeliveryMin is 0', () => {
    renderHeader({ ...CONFIG, delivery: { charge: 60, freeDeliveryMin: 0 } });
    expect(screen.queryByText(/Free delivery over/)).toBeNull();
    expect(screen.getByText(/Cash on Delivery across Bangladesh/)).toBeDefined();
  });
});

describe('Header cart count (single source: CartContext cartCount)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('badge and accessible name agree with the persisted cart (never a false "0 Cart")', () => {
    localStorage.setItem(
      'ecomate_cart',
      JSON.stringify([{ id: 'p1', name: 'Test', price: 100, quantity: 1 }]),
    );
    renderHeader();
    const link = screen.getByRole('link', { name: 'Cart, 1 item' });
    expect(link.textContent).toContain('1');
    expect(link.textContent).not.toContain('0');
  });

  it('badge and accessible name update together on add-to-cart', () => {
    renderHeader();
    expect(screen.getByRole('link', { name: 'Cart, 0 items' })).toBeDefined();
    fireEvent.click(screen.getByText('add-item'));
    const link = screen.getByRole('link', { name: 'Cart, 1 item' });
    expect(link.textContent).toContain('1');
    expect(link.textContent).not.toContain('0');
  });

  it('adopts a cart change from another tab via the storage event', () => {
    renderHeader();
    expect(screen.getByRole('link', { name: 'Cart, 0 items' })).toBeDefined();
    const next = JSON.stringify([
      { id: 'p1', name: 'Test', price: 100, quantity: 2 },
    ]);
    localStorage.setItem('ecomate_cart', next);
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'ecomate_cart', newValue: next }),
      );
    });
    expect(screen.getByRole('link', { name: 'Cart, 2 items' })).toBeDefined();
  });
});
