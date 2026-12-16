import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StorefrontConfigProvider } from '@/context/StorefrontConfigContext';
import type { StorefrontConfig } from '@/lib/api/storefront-config';
import type { MyReferral } from '@/lib/api/referrals';
import ReferralPage from '../page';

const auth = vi.hoisted(() => ({
  current: { user: null as unknown, loading: false },
}));
const getMyReferral = vi.hoisted(() => vi.fn());

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => auth.current,
}));
vi.mock('@/lib/api/referrals', () => ({
  getMyReferral,
}));

function referral(overrides: Partial<MyReferral> = {}): MyReferral {
  return {
    code: 'ABC123',
    isActive: true,
    totalReferrals: 0,
    totalReward: '0',
    pendingReferrals: 0,
    convertedReferrals: 0,
    rewards: [],
    settings: {
      enabled: true,
      rewardAmountPoisha: 10000,
      friendRewardAmountPoisha: 5000,
      minOrderPoisha: 0,
      rewardTrigger: 'placed',
    },
    ...overrides,
  };
}

function renderPage(licenseFeatures: string[]) {
  const config = {
    currency: { code: 'BDT', symbol: '৳' },
    licenseFeatures,
  } as unknown as StorefrontConfig;
  return render(
    <StorefrontConfigProvider initialConfig={config}>
      <ReferralPage />
    </StorefrontConfigProvider>,
  );
}

describe('/referral page', () => {
  beforeEach(() => {
    auth.current = { user: null, loading: false };
    getMyReferral.mockReset();
    getMyReferral.mockResolvedValue(referral());
  });

  it('shows not-available and never fetches when the license lacks storefront_referral', () => {
    renderPage([]);
    expect(screen.getByText('Referral not available')).toBeDefined();
    expect(getMyReferral).not.toHaveBeenCalled();
  });

  it('prompts sign-in via /account when enabled but signed out', () => {
    renderPage(['storefront_referral']);
    const signIn = screen.getByText('Sign in').closest('a');
    expect(signIn?.getAttribute('href')).toBe('/account');
    expect(getMyReferral).not.toHaveBeenCalled();
  });

  it('renders the customer referral section (link + code) when enabled and signed in', async () => {
    auth.current = { user: { email: 'a@example.com' }, loading: false };
    renderPage(['storefront_referral']);
    const input = await screen.findByLabelText('Your referral link');
    expect((input as HTMLInputElement).value).toContain('/refer/ABC123');
    expect(getMyReferral).toHaveBeenCalledTimes(1);
  });

  it('shows not-available (not a blank page) when the program is disabled in settings', async () => {
    auth.current = { user: { email: 'a@example.com' }, loading: false };
    getMyReferral.mockResolvedValue(
      referral({
        settings: {
          enabled: false,
          rewardAmountPoisha: 0,
          friendRewardAmountPoisha: 0,
          minOrderPoisha: 0,
          rewardTrigger: 'placed',
        },
      }),
    );
    renderPage(['storefront_referral']);
    expect(await screen.findByText('Referral not available')).toBeDefined();
  });
});
