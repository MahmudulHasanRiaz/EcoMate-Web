import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  CustomerSocialSignIn,
  parseSocialAuthParams,
} from '../CustomerSocialSignIn';
import { getEnabledProviders } from '@/lib/api/auth';
import { authClient } from '@/lib/better-auth-client';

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

vi.mock('@/lib/better-auth-client', () => ({
  authClient: {
    signIn: { social: vi.fn(), email: vi.fn(), emailOtp: vi.fn() },
    signUp: { email: vi.fn() },
    signOut: vi.fn().mockResolvedValue(undefined),
    emailOtp: { sendVerificationOtp: vi.fn() },
    phoneNumber: { sendOtp: vi.fn(), verify: vi.fn() },
    twoFactor: { verifyTotp: vi.fn(), verifyBackupCode: vi.fn() },
    changePassword: vi.fn(),
    getSession: vi.fn().mockResolvedValue({ data: null }),
  },
}));

const mockGetEnabledProviders = vi.mocked(getEnabledProviders);
const mockSignInSocial = vi.mocked(authClient.signIn.social);

describe('parseSocialAuthParams', () => {
  it('detects the success landing', () => {
    expect(parseSocialAuthParams('?signedIn=social')).toEqual({
      signedIn: true,
      socialError: false,
    });
  });

  it('detects the failure landing', () => {
    expect(parseSocialAuthParams('?socialError=1')).toEqual({
      signedIn: false,
      socialError: true,
    });
  });

  it('returns false for an unrelated query', () => {
    expect(parseSocialAuthParams('?foo=bar')).toEqual({
      signedIn: false,
      socialError: false,
    });
  });
});

describe('CustomerSocialSignIn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when no provider is configured (and no divider)', async () => {
    mockGetEnabledProviders.mockResolvedValue([]);
    const { container } = render(<CustomerSocialSignIn />);
    await waitFor(() =>
      expect(mockGetEnabledProviders).toHaveBeenCalledTimes(1),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing while the providers list is loading', () => {
    mockGetEnabledProviders.mockReturnValue(
      new Promise(() => {}) as never,
    );
    const { container } = render(<CustomerSocialSignIn />);
    expect(container).toBeEmptyDOMElement();
  });

  it('one provider renders a single full-width "Login with Google" button', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
    ]);
    render(<CustomerSocialSignIn />);
    const button = await screen.findByRole('button', {
      name: 'Login with Google',
    });
    expect(button).toBeTruthy();
    // The "or" divider is present here (it separates social from the
    // email form); the zero-provider case above is the one with no
    // divider at all.
    expect(screen.getByText('or')).toBeTruthy();
  });

  it('sign-up mode labels the single button "Sign up with Google"', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
    ]);
    render(<CustomerSocialSignIn mode="sign-up" />);
    expect(
      await screen.findByRole('button', { name: 'Sign up with Google' }),
    ).toBeTruthy();
  });

  it('two providers render two compact name buttons side by side', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
      { id: 'github', label: 'GitHub' },
    ]);
    render(<CustomerSocialSignIn />);
    expect(
      await screen.findByRole('button', { name: 'Continue with Google' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeTruthy();
  });

  it('three providers render all three', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
      { id: 'github', label: 'GitHub' },
      { id: 'facebook', label: 'Facebook' },
    ]);
    render(<CustomerSocialSignIn />);
    for (const label of ['Google', 'GitHub', 'Facebook']) {
      expect(
        await screen.findByRole('button', {
          name: `Continue with ${label}`,
        }),
      ).toBeTruthy();
    }
  });

  it('clicking a provider starts Better Auth social sign-in with the account return URLs', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
    ]);
    mockSignInSocial.mockResolvedValue(undefined as never);
    render(<CustomerSocialSignIn />);
    const button = await screen.findByRole('button', {
      name: 'Login with Google',
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(mockSignInSocial).toHaveBeenCalledWith({
        provider: 'google',
        callbackURL: expect.stringContaining('/account?signedIn=social'),
        errorCallbackURL: expect.stringContaining('/account?socialError=1'),
      }),
    );
  });

  it('a failed sign-in surfaces the error through onSocialError and re-enables the button', async () => {
    mockGetEnabledProviders.mockResolvedValue([
      { id: 'google', label: 'Google' },
    ]);
    mockSignInSocial.mockRejectedValue(new Error('provider down'));
    const onSocialError = vi.fn();
    render(<CustomerSocialSignIn onSocialError={onSocialError} />);
    const button = await screen.findByRole('button', {
      name: 'Login with Google',
    });
    fireEvent.click(button);
    await waitFor(() => expect(onSocialError).toHaveBeenCalledTimes(1));
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('a failed providers list renders nothing instead of breaking the form', async () => {
    mockGetEnabledProviders.mockRejectedValue(new Error('api down'));
    const { container } = render(<CustomerSocialSignIn />);
    await waitFor(() =>
      expect(mockGetEnabledProviders).toHaveBeenCalledTimes(1),
    );
    expect(container).toBeEmptyDOMElement();
  });
});
