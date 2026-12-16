import { useState, useEffect, FormEvent } from 'react'
import { getMe } from '../api/client'
import { Store, KeyRound, Mail, MessageSquare, ShieldCheck } from 'lucide-react'
import { EcoMateLoader } from '../components/ecomate-loader'
import { SafeImage } from '../components/safe-image'
import { apiUrl } from '../lib/api-base'
import { authClient } from '../lib/better-auth-client'
import { isPosRole } from '../lib/auth-session'
import {
  fetchLoginMethods,
  availableSignInMethods,
  DEFAULT_LOGIN_METHODS,
  type LoginMethods,
  type SignInMethod,
  normalizeBdPhone,
} from '../lib/login-methods'

interface Props { onSuccess: () => void }

type Step = 'credentials' | 'otp-code' | 'totp'

const inputClass =
  'w-full rounded-xl border border-slate-800 bg-slate-900/50 py-3 pl-11 pr-4 text-sm text-slate-200 placeholder-slate-600 outline-none transition-all duration-200 focus:border-emerald-500 focus:bg-slate-900 focus:ring-2 focus:ring-emerald-500/20'
const labelClass = 'block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2'

/**
 * POS sign-in (Phase 3, Better Auth issuing side). Password by default;
 * email/phone OTP options render only when login-methods enables them;
 * TOTP challenge when the account has two-factor on. Role gate
 * (cashier/admin/superadmin) is enforced after sign-in via /auth/me —
 * a rejected session is revoked immediately.
 */
export function LoginPage({ onSuccess }: Props) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [storeLogo, setStoreLogo] = useState<string | null>(null)
  const [methods, setMethods] = useState<LoginMethods>(DEFAULT_LOGIN_METHODS)
  const [method, setMethod] = useState<SignInMethod>('password')
  const [step, setStep] = useState<Step>('credentials')
  const [otpTarget, setOtpTarget] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [useBackupCode, setUseBackupCode] = useState(false)
  const [trustDevice, setTrustDevice] = useState(false)

  useEffect(() => {
    fetch(apiUrl('/system-settings/branding'), { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.storeLogo) setStoreLogo(d.storeLogo) })
      .catch(() => {}) // silently fall back
    fetchLoginMethods().then((m) => {
      setMethods(m)
      const available = availableSignInMethods(m)
      if (available.length && !available.includes('password')) setMethod(available[0])
    })
  }, [])

  async function finishSignIn(): Promise<boolean> {
    const res = await getMe()
    const user = res.data?.user || res.data
    if (!isPosRole(user?.role)) {
      await authClient.signOut().catch(() => {})
      setError('Access denied. Cashier or admin role required.')
      return false
    }
    // No token is stored for BA sessions — the httpOnly cookie is the
    // session. A pre-cutover legacy token, if any, is left for the
    // dual-acceptance window and cleared on sign-out/expiry.
    onSuccess()
    return true
  }

  const handlePassword = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const { data, error: baError } = await authClient.signIn.email({ email, password })
      if (baError) {
        setError(baError.message || 'Login failed')
        return
      }
      if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep('totp')
        return
      }
      await finishSignIn()
    } catch {
      setError('Login failed. Please check your connection.')
    } finally {
      setLoading(false)
    }
  }

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const { error: baError } = method === 'email-otp'
        ? await authClient.emailOtp.sendVerificationOtp({ email: otpTarget.trim(), type: 'sign-in' })
        : await authClient.phoneNumber.sendOtp({ phoneNumber: normalizeBdPhone(otpTarget) })
      if (baError) {
        setError(baError.message || 'Could not send the code. Please try again.')
        return
      }
      setStep('otp-code')
    } catch {
      setError('Could not send the code. Please check your connection.')
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const { data, error: baError } = method === 'email-otp'
        ? await authClient.signIn.emailOtp({ email: otpTarget.trim(), otp: otpCode.trim() })
        : await authClient.phoneNumber.verify({ phoneNumber: normalizeBdPhone(otpTarget), code: otpCode.trim() })
      if (baError) {
        setError(baError.message || 'Invalid or expired code.')
        return
      }
      if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep('totp')
        return
      }
      await finishSignIn()
    } catch {
      setError('Login failed. Please check your connection.')
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyTotp = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const { error: baError } = useBackupCode
        ? await authClient.twoFactor.verifyBackupCode({ code: totpCode.trim(), trustDevice })
        : await authClient.twoFactor.verifyTotp({ code: totpCode.trim(), trustDevice })
      if (baError) {
        setError(baError.message || 'Invalid code. Please try again.')
        return
      }
      await finishSignIn()
    } catch {
      setError('Login failed. Please check your connection.')
    } finally {
      setLoading(false)
    }
  }

  const available = availableSignInMethods(methods)
  const onSubmit =
    step === 'totp' ? handleVerifyTotp
    : step === 'otp-code' ? handleVerifyOtp
    : method === 'password' ? handlePassword
    : handleSendOtp

  return (
    <div className="relative flex h-screen items-center justify-center overflow-hidden bg-slate-950">
      <div className="absolute -left-20 -top-20 h-96 w-96 rounded-full bg-emerald-500/10 blur-[100px]" />
      <div className="absolute -bottom-20 -right-20 h-96 w-96 rounded-full bg-teal-500/10 blur-[100px]" />

      <form
        onSubmit={onSubmit}
        className="glass-dark relative z-10 w-full max-w-md rounded-2xl p-8 text-white shadow-2xl transition-all duration-300"
      >
        <div className="mb-8 flex flex-col items-center">
          {storeLogo ? (
            <SafeImage
              src={storeLogo}
              alt="Store"
              className="h-16 w-16 rounded-2xl object-cover ring-1 ring-emerald-500/30"
              resizeWidth={128}
              resizeHeight={128}
              loading="eager"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/30">
              <Store size={28} />
            </div>
          )}
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-100">EcoMate POS</h1>
          <p className="mt-1 text-sm text-slate-400">Sign in to your checkout terminal</p>
        </div>

        {error && (
          <div className="mb-6 rounded-xl bg-rose-500/10 border border-rose-500/20 p-4 text-sm text-rose-400 animate-in fade-in slide-in-from-top-1 duration-200">
            {error}
          </div>
        )}

        {step === 'credentials' && available.length > 1 && (
          <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-900/60 p-1" role="tablist" aria-label="Sign-in method">
            {available.includes('password') && (
              <button type="button" onClick={() => setMethod('password')}
                className={`rounded-lg py-2 text-xs font-semibold ${method === 'password' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'}`}>
                Password
              </button>
            )}
            {available.includes('email-otp') && (
              <button type="button" onClick={() => setMethod('email-otp')}
                className={`rounded-lg py-2 text-xs font-semibold ${method === 'email-otp' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'}`}>
                Email code
              </button>
            )}
            {available.includes('phone-otp') && (
              <button type="button" onClick={() => setMethod('phone-otp')}
                className={`rounded-lg py-2 text-xs font-semibold ${method === 'phone-otp' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'}`}>
                Phone code
              </button>
            )}
          </div>
        )}

        <div className="space-y-4">
          {step === 'totp' ? (
            <>
              <div>
                <label className={labelClass}>
                  {useBackupCode ? 'Backup code' : 'Authentication code'}
                </label>
                <div className="relative">
                  <ShieldCheck className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  <input className={inputClass} inputMode={useBackupCode ? 'text' : 'numeric'}
                    autoComplete="one-time-code" placeholder={useBackupCode ? 'Enter backup code' : '123456'}
                    value={totpCode} onChange={(e) => setTotpCode(e.target.value)} required autoFocus />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={trustDevice}
                  onChange={(e) => setTrustDevice(e.target.checked)} />
                Trust this device
              </label>
              <button type="button" className="text-sm text-slate-400 hover:text-slate-200"
                onClick={() => { setUseBackupCode(!useBackupCode); setTotpCode('') }}>
                {useBackupCode ? 'Use authenticator app code' : 'Use a backup code'}
              </button>
            </>
          ) : step === 'otp-code' ? (
            <div>
              <label className={labelClass}>Verification code</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                <input className={inputClass} inputMode="numeric" autoComplete="one-time-code"
                  placeholder="123456" value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)} required autoFocus />
              </div>
              <p className="mt-2 text-xs text-slate-400">Code sent to {otpTarget}</p>
            </div>
          ) : method === 'password' ? (
            <>
              <div>
                <label className={labelClass}>Email Address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  <input className={inputClass} type="email" placeholder="Enter email address"
                    value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
                </div>
              </div>
              <div>
                <label className={labelClass}>Password</label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  <input className={inputClass} type="password" placeholder="Enter password"
                    value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
              </div>
            </>
          ) : (
            <div>
              <label className={labelClass}>
                {method === 'email-otp' ? 'Email Address' : 'Phone Number'}
              </label>
              <div className="relative">
                {method === 'email-otp'
                  ? <Mail className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  : <MessageSquare className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />}
                <input className={inputClass}
                  type={method === 'email-otp' ? 'email' : 'tel'}
                  placeholder={method === 'email-otp' ? 'Enter email address' : '+8801700000000'}
                  value={otpTarget} onChange={(e) => setOtpTarget(e.target.value)} required autoFocus />
              </div>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="mt-8 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
        >
          {loading ? (
            <>
              <EcoMateLoader size="sm" tone="current" />
              <span>Signing you in...</span>
            </>
          ) : (
            <span>
              {step === 'totp' ? 'Verify'
                : step === 'credentials' && method !== 'password' ? 'Send code'
                : 'Launch POS Terminal'}
            </span>
          )}
        </button>
      </form>
    </div>
  )
}
