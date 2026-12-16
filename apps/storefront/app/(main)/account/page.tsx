"use client";

import { useState, useEffect } from 'react';
import { EcoMateLoader } from '../../../components/EcoMateLoader';
import { useAuth } from '@/context/AuthContext';
import { Sidebar } from './Sidebar';
import { ProfileSection } from './sections/ProfileSection';
import { OrdersSection } from './sections/OrdersSection';
import { AddressesSection } from './sections/AddressesSection';
import { SettingsSection } from './sections/SettingsSection';
import { HrSection } from './sections/HrSection';
import { ReferralSection } from './sections/ReferralSection';
import { useRouter } from 'next/navigation';
import {
  CustomerSocialSignIn,
  parseSocialAuthParams,
} from '@/components/CustomerSocialSignIn';
import { CustomerLoginBrandHeader } from '@/components/CustomerLoginBrandHeader';
import { getLoginMethods, type LoginMethods } from '@/lib/api/auth';

type Section = 'profile' | 'orders' | 'addresses' | 'settings' | 'hr' | 'referral';

export default function AccountPage() {
  const { user, loading, login, register, refreshUser, sendEmailOtp, loginWithEmailOtp, sendPhoneOtp, loginWithPhoneOtp, verifyTwoFactor } = useAuth();
  const router = useRouter();
  const [activeSection, setActiveSection] = useState<Section>('profile');
  const [isLoginMode, setIsLoginMode] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // Phase 3: OTP options render only when login-methods enables them;
  // TOTP step appears when BA pauses sign-in for two-factor.
  const [loginMethods, setLoginMethods] = useState<LoginMethods | null>(null);
  const [otpMethod, setOtpMethod] = useState<'email' | 'phone' | null>(null);
  const [otpTarget, setOtpTarget] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [trustDevice, setTrustDevice] = useState(false);

  useEffect(() => {
    getLoginMethods().then(setLoginMethods).catch(() => setLoginMethods(null));
  }, []);

  // Better Auth social return landing: the social widget redirects here
  // with ?signedIn=social (success) or ?socialError=1 (failure). On
  // success the BA session cookie is already set, so refreshUser()
  // (GET /auth/me, dual-mode guard) picks the user up — including a
  // fresh social sign-up, whose profile the guard auto-creates. The
  // params are then cleared from the URL so a reload does not replay
  // the handling. Read from window.location in an effect (not
  // useSearchParams) so this client page needs no Suspense boundary.
  useEffect(() => {
    if (loading || user) return;
    const { signedIn, socialError } = parseSocialAuthParams(
      window.location.search,
    );
    if (!signedIn && !socialError) return;
    window.history.replaceState(null, '', '/account');
    if (socialError) {
      setError('Social sign-in failed. Please try again or sign in with email.');
      return;
    }
    refreshUser().catch(() => {});
  }, [loading, user, refreshUser]);

  if (loading) {
    return (
      <div className="max-w-md mx-auto px-4 py-24 flex items-center justify-center">
        <EcoMateLoader size="lg" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-12 md:py-24">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8">
          <div className="text-center mb-6">
            <CustomerLoginBrandHeader />
            <h2 className="text-2xl font-bold text-gray-800 mt-4">
              {isLoginMode ? 'Welcome Back' : 'Create Account'}
            </h2>
          </div>

          <div className="mb-5">
            <CustomerSocialSignIn
              mode={isLoginMode ? 'sign-in' : 'sign-up'}
              onSocialError={() =>
                setError(
                  'Social sign-in failed. Please try again or sign in with email.',
                )
              }
            />
          </div>

          <form onSubmit={async (e) => {
            e.preventDefault(); setError(''); setSubmitting(true);
            try {
              const outcome = isLoginMode
                ? await login(email, password)
                : await register({ firstName, lastName, username, email, phoneNumber, password });
              if (outcome.twoFactorRequired) setTotpRequired(true);
            } catch (err: any) {
              setError(err?.response?.data?.message || err?.message || 'Authentication failed');
            } finally { setSubmitting(false); }
          }} className="space-y-4">
            {!isLoginMode && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-600 ml-1">First Name</label>
                    <input type="text" value={firstName} onChange={e => setFirstName(e.target.value)} placeholder="John" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-600 ml-1">Last Name</label>
                    <input type="text" value={lastName} onChange={e => setLastName(e.target.value)} placeholder="Doe" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600 ml-1">Username</label>
                  <input type="text" value={username} onChange={e => setUsername(e.target.value)} placeholder="johndoe" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600 ml-1">Phone Number</label>
                  <input type="tel" value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} placeholder="+8801700000000" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" />
                </div>
              </>
            )}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 ml-1">Email</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" required />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 ml-1">Password</label>
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" required />
            </div>
            {error && <div className="text-red-500 text-xs font-medium bg-red-50 p-3 rounded-xl">{error}</div>}
            <button type="submit" disabled={submitting} className="w-full h-12 bg-brand-blue hover:bg-brand-blue/90 text-white font-bold rounded-xl transition-all shadow-lg shadow-brand-blue/20 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center">
              {submitting ? <EcoMateLoader size="sm" tone="current" /> : (isLoginMode ? 'Sign In' : 'Create Account')}
            </button>
          </form>

          {totpRequired && (
            <form onSubmit={async (e) => {
              e.preventDefault(); setError(''); setSubmitting(true);
              try {
                await verifyTwoFactor(totpCode, { backupCode: useBackupCode, trustDevice });
                setTotpRequired(false);
              } catch (err: any) {
                setError(err?.message || 'Invalid code. Please try again.');
              } finally { setSubmitting(false); }
            }} className="space-y-4 mt-6 border-t border-gray-100 pt-6">
              <p className="text-sm font-semibold text-gray-700">Two-factor authentication</p>
              <p className="text-xs text-gray-500">
                {useBackupCode ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              <input value={totpCode} onChange={e => setTotpCode(e.target.value)}
                inputMode={useBackupCode ? 'text' : 'numeric'} autoComplete="one-time-code"
                placeholder={useBackupCode ? 'Enter backup code' : '123456'}
                className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" required />
              <label className="flex items-center gap-2 text-sm text-gray-600">
                <input type="checkbox" checked={trustDevice} onChange={e => setTrustDevice(e.target.checked)} />
                Trust this device
              </label>
              <button type="submit" disabled={submitting} className="w-full h-12 bg-brand-blue hover:bg-brand-blue/90 text-white font-bold rounded-xl transition-all disabled:opacity-60">
                Verify
              </button>
              <button type="button" onClick={() => { setUseBackupCode(!useBackupCode); setTotpCode(''); }}
                className="text-sm font-bold text-brand-blue hover:underline">
                {useBackupCode ? 'Use authenticator app code' : 'Use a backup code'}
              </button>
            </form>
          )}

          {isLoginMode && !totpRequired && (loginMethods?.emailOtp || loginMethods?.phoneOtp) && (
            <div className="mt-6 border-t border-gray-100 pt-6 space-y-4">
              {!otpMethod && (
                <div className="grid gap-2">
                  {loginMethods?.emailOtp && (
                    <button type="button" onClick={() => setOtpMethod('email')}
                      className="w-full h-12 border border-gray-200 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-50">
                      Sign in with email code
                    </button>
                  )}
                  {loginMethods?.phoneOtp && (
                    <button type="button" onClick={() => setOtpMethod('phone')}
                      className="w-full h-12 border border-gray-200 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-50">
                      Sign in with phone code
                    </button>
                  )}
                </div>
              )}
              {otpMethod && !otpSent && (
                <form onSubmit={async (e) => {
                  e.preventDefault(); setError(''); setSubmitting(true);
                  try {
                    if (otpMethod === 'email') await sendEmailOtp(otpTarget);
                    else await sendPhoneOtp(otpTarget);
                    setOtpSent(true);
                  } catch (err: any) {
                    setError(err?.message || 'Could not send the code. Please try again.');
                  } finally { setSubmitting(false); }
                }} className="space-y-4">
                  <input type={otpMethod === 'email' ? 'email' : 'tel'} value={otpTarget}
                    onChange={e => setOtpTarget(e.target.value)}
                    placeholder={otpMethod === 'email' ? 'name@example.com' : '+8801700000000'}
                    className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" required />
                  <button type="submit" disabled={submitting} className="w-full h-12 bg-brand-blue hover:bg-brand-blue/90 text-white font-bold rounded-xl transition-all disabled:opacity-60">
                    Send code
                  </button>
                  <button type="button" onClick={() => setOtpMethod(null)}
                    className="text-sm font-bold text-brand-blue hover:underline">Back</button>
                </form>
              )}
              {otpMethod && otpSent && (
                <form onSubmit={async (e) => {
                  e.preventDefault(); setError(''); setSubmitting(true);
                  try {
                    const outcome = otpMethod === 'email'
                      ? await loginWithEmailOtp(otpTarget, otpCode)
                      : await loginWithPhoneOtp(otpTarget, otpCode);
                    if (outcome.twoFactorRequired) setTotpRequired(true);
                  } catch (err: any) {
                    setError(err?.message || 'Invalid or expired code.');
                  } finally { setSubmitting(false); }
                }} className="space-y-4">
                  <p className="text-xs text-gray-500">Enter the code sent to {otpTarget}.</p>
                  <input value={otpCode} onChange={e => setOtpCode(e.target.value)}
                    inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
                    className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:bg-white focus:border-brand-blue text-sm" required />
                  <button type="submit" disabled={submitting} className="w-full h-12 bg-brand-blue hover:bg-brand-blue/90 text-white font-bold rounded-xl transition-all disabled:opacity-60">
                    Sign In
                  </button>
                  <button type="button" onClick={() => { setOtpMethod(null); setOtpSent(false); setOtpCode(''); }}
                    className="text-sm font-bold text-brand-blue hover:underline">Back</button>
                </form>
              )}
            </div>
          )}

          <div className="mt-8 text-center border-t border-gray-100 pt-6">
            <span className="text-sm text-gray-500 mr-2">
              {isLoginMode ? "Don't have an account?" : "Already have an account?"}
            </span>
            <button type="button" onClick={() => setIsLoginMode(!isLoginMode)} className="text-sm font-bold text-brand-blue hover:underline">
              {isLoginMode ? 'Sign Up' : 'Sign In'}
            </button>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-gray-400">
          By continuing, you agree to our{' '}
          <a href="/terms-conditions" className="underline hover:text-gray-600">
            Terms of Service
          </a>{' '}
          and{' '}
          <a href="/privacy-policy" className="underline hover:text-gray-600">
            Privacy Policy
          </a>
          .
        </p>
      </div>
    );
  }

  const renderSection = () => {
    const canViewHr = user?.isEmployee || user?.role === 'employee';
    switch (activeSection) {
      case 'profile': return <ProfileSection />;
      case 'orders': return <OrdersSection />;
      case 'addresses': return <AddressesSection />;
      case 'settings': return <SettingsSection />;
      case 'referral': return <ReferralSection />;
      case 'hr': return canViewHr ? <HrSection /> : <ProfileSection />;
      default: return <ProfileSection />;
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 md:py-12">
      <div className="flex flex-col md:flex-row gap-8">
        <div className="w-full md:w-80 flex-shrink-0">
          <Sidebar activeSection={activeSection} onNavigate={setActiveSection} />
        </div>
        <div className="flex-1 space-y-6">
          {renderSection()}
        </div>
      </div>
    </div>
  );
}
