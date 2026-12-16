import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Link, useNavigate } from '@tanstack/react-router'
import { LogIn, CircleAlert, Mail, MessageSquare, ShieldCheck } from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { apiClient } from '@/lib/api-client'
import { authClient } from '@/lib/better-auth-client'
import {
  fetchLoginMethods,
  availableSignInMethods,
  enabledSocialProviders,
  DEFAULT_LOGIN_METHODS,
  normalizeBdPhone,
  type LoginMethods,
  type SignInMethod,
  type SocialProviderId,
} from '@/lib/login-methods'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/password-input'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

const formSchema = z.object({
  email: z.email({
    error: (iss) => (iss.input === '' ? 'Please enter your email.' : undefined),
  }),
  password: z
    .string()
    .min(1, 'Please enter your password.')
    .min(6, 'Password must be at least 6 characters long.'),
})

interface UserAuthFormProps extends React.HTMLAttributes<HTMLFormElement> {
  redirectTo?: string
}

type Step = 'credentials' | 'otp-code' | 'totp'

const SOCIAL_LABELS: Record<SocialProviderId, string> = {
  google: 'Google',
  github: 'GitHub',
  facebook: 'Facebook',
}

const CUSTOMER_MESSAGE =
  'You are signed in with a customer account. Customer accounts cannot access the admin application. Please sign in to the storefront instead.'

/**
 * Admin sign-in (Phase 3, Better Auth issuing side).
 *
 * - Password via BA `signIn.email` (old passwords keep working: backend
 *   dual-verify + transparent re-hash).
 * - Email OTP / phone OTP options render ONLY when the backend login-
 *   methods payload enables them (enabled + provider configured +
 *   licensed). Default deployment: password + social, exactly as before.
 * - Social buttons render only for configured providers.
 * - TOTP challenge step when BA returns `twoFactorRedirect`, with
 *   backup-code fallback and a trust-this-device option.
 * - Customer role is rejected after sign-in (decision D2): the BA
 *   session is revoked immediately and a clear message is shown.
 */
export function UserAuthForm({ className, redirectTo, ...props }: UserAuthFormProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [customerBlocked, setCustomerBlocked] = useState('')
  const [methods, setMethods] = useState<LoginMethods>(DEFAULT_LOGIN_METHODS)
  const [method, setMethod] = useState<SignInMethod>('password')
  const [step, setStep] = useState<Step>('credentials')
  const [otpTarget, setOtpTarget] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [useBackupCode, setUseBackupCode] = useState(false)
  const [trustDevice, setTrustDevice] = useState(false)
  const navigate = useNavigate()
  const { auth } = useAuthStore()

  useEffect(() => {
    let cancelled = false
    fetchLoginMethods().then((m) => {
      if (cancelled) return
      setMethods(m)
      const available = availableSignInMethods(m)
      if (available.length && !available.includes(method)) {
        setMethod(available[0])
      }
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { email: '', password: '' },
  })

  /** After any BA sign-in: load the profile, enforce the customer gate. */
  async function finishSignIn(): Promise<boolean> {
    const res = await apiClient.get('/auth/me')
    const u = res.data?.user || res.data
    if (!u?.id) throw new Error('Sign-in failed. Please try again.')
    if (u.role === 'customer') {
      // D2 post-sign-in role gate: revoke the just-created BA session so
      // a customer credential never holds an admin-usable session.
      await authClient.signOut().catch(() => {})
      auth.reset()
      setCustomerBlocked(CUSTOMER_MESSAGE)
      return false
    }
    auth.setUser({
      id: u.id,
      email: u.email,
      role: u.role,
      permissions: u.permissions || [],
      firstName: u.firstName,
      lastName: u.lastName,
      username: u.username,
      twoFactorEnabled: u.twoFactorEnabled,
    })
    auth.setSessionState('authenticated')
    navigate({ to: redirectTo || '/', replace: true })
    toast.success('Welcome back!')
    return true
  }

  function baErrorMessage(error: unknown, fallback: string): string {
    const e = error as { message?: string; status?: number } | null
    if (e?.status === 429) return 'Too many attempts. Please wait and try again.'
    return e?.message || fallback
  }

  async function onPasswordSubmit(data: z.infer<typeof formSchema>) {
    setIsLoading(true)
    setCustomerBlocked('')
    try {
      const { data: result, error } = await authClient.signIn.email({
        email: data.email,
        password: data.password,
      })
      if (error) {
        toast.error(baErrorMessage(error, 'Invalid email or password.'))
        return
      }
      if ((result as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep('totp')
        return
      }
      await finishSignIn()
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setIsLoading(false)
    }
  }

  async function onSendOtp() {
    const target = otpTarget.trim()
    if (!target) {
      toast.error(method === 'email-otp' ? 'Please enter your email.' : 'Please enter your phone number.')
      return
    }
    setIsLoading(true)
    setCustomerBlocked('')
    try {
      const { error } =
        method === 'email-otp'
          ? await authClient.emailOtp.sendVerificationOtp({
              email: target,
              type: 'sign-in',
            })
          : await authClient.phoneNumber.sendOtp({ phoneNumber: normalizeBdPhone(target) })
      if (error) {
        toast.error(baErrorMessage(error, 'Could not send the code. Please try again.'))
        return
      }
      setStep('otp-code')
      toast.success('Code sent. Check your inbox.')
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setIsLoading(false)
    }
  }

  async function onVerifyOtp() {
    if (!otpCode.trim()) {
      toast.error('Please enter the code.')
      return
    }
    setIsLoading(true)
    try {
      const { data: result, error } =
        method === 'email-otp'
          ? await authClient.signIn.emailOtp({ email: otpTarget.trim(), otp: otpCode.trim() })
          : await authClient.phoneNumber.verify({
              phoneNumber: normalizeBdPhone(otpTarget),
              code: otpCode.trim(),
            })
      if (error) {
        toast.error(baErrorMessage(error, 'Invalid or expired code.'))
        return
      }
      if ((result as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setStep('totp')
        return
      }
      await finishSignIn()
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setIsLoading(false)
    }
  }

  async function onVerifyTotp() {
    if (!totpCode.trim()) {
      toast.error('Please enter the code.')
      return
    }
    setIsLoading(true)
    try {
      const { error } = useBackupCode
        ? await authClient.twoFactor.verifyBackupCode({
            code: totpCode.trim(),
            trustDevice,
          })
        : await authClient.twoFactor.verifyTotp({
            code: totpCode.trim(),
            trustDevice,
          })
      if (error) {
        toast.error(baErrorMessage(error, 'Invalid code. Please try again.'))
        return
      }
      await finishSignIn()
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setIsLoading(false)
    }
  }

  async function onSocial(provider: SocialProviderId) {
    setIsLoading(true)
    try {
      await authClient.signIn.social({
        provider,
        callbackURL: `${window.location.origin}/admin/`,
      })
    } catch {
      toast.error('Social sign-in failed. Please try again.')
      setIsLoading(false)
    }
  }

  const available = availableSignInMethods(methods)
  const social = enabledSocialProviders(methods)

  if (step === 'totp') {
    return (
      <div className={cn('grid gap-3', className)}>
        <div className='flex items-center gap-2 text-sm font-medium'>
          <ShieldCheck className='h-4 w-4' />
          Two-factor authentication
        </div>
        <p className='text-sm text-muted-foreground'>
          {useBackupCode
            ? 'Enter one of your backup codes.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        <div className='grid gap-2'>
          <Label htmlFor='totp-code'>{useBackupCode ? 'Backup code' : 'Authentication code'}</Label>
          <Input
            id='totp-code'
            inputMode={useBackupCode ? 'text' : 'numeric'}
            autoComplete='one-time-code'
            placeholder={useBackupCode ? 'Enter backup code' : '123456'}
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            autoFocus
          />
        </div>
        <div className='flex items-center gap-2'>
          <Checkbox
            id='trust-device'
            checked={trustDevice}
            onCheckedChange={(v) => setTrustDevice(v === true)}
          />
          <Label htmlFor='trust-device' className='text-sm font-normal'>
            Trust this device
          </Label>
        </div>
        <Button onClick={onVerifyTotp} disabled={isLoading}>
          {isLoading ? <EcoMateLoader size='md' className='text-white dark:text-white' /> : <ShieldCheck />}
          Verify
        </Button>
        <button
          type='button'
          className='text-sm font-medium text-muted-foreground hover:opacity-75'
          onClick={() => {
            setUseBackupCode(!useBackupCode)
            setTotpCode('')
          }}
        >
          {useBackupCode ? 'Use authenticator app code' : 'Use a backup code'}
        </button>
      </div>
    )
  }

  if (step === 'otp-code') {
    return (
      <div className={cn('grid gap-3', className)}>
        <p className='text-sm text-muted-foreground'>
          Enter the code sent to {otpTarget}.
        </p>
        <div className='grid gap-2'>
          <Label htmlFor='otp-code'>Verification code</Label>
          <Input
            id='otp-code'
            inputMode='numeric'
            autoComplete='one-time-code'
            placeholder='123456'
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value)}
            autoFocus
          />
        </div>
        <Button onClick={onVerifyOtp} disabled={isLoading}>
          {isLoading ? <EcoMateLoader size='md' className='text-white dark:text-white' /> : <LogIn />}
          Sign in
        </Button>
        <div className='flex items-center justify-between text-sm'>
          <button
            type='button'
            className='font-medium text-muted-foreground hover:opacity-75'
            onClick={onSendOtp}
            disabled={isLoading}
          >
            Resend code
          </button>
          <button
            type='button'
            className='font-medium text-muted-foreground hover:opacity-75'
            onClick={() => {
              setStep('credentials')
              setOtpCode('')
            }}
          >
            Back
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className='grid gap-3'>
      {customerBlocked && (
        <div
          role='alert'
          className='flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
        >
          <CircleAlert className='h-4 w-4 mt-0.5 shrink-0' />
          <span>{customerBlocked}</span>
        </div>
      )}

      {available.length > 1 && (
        <div className='grid grid-cols-3 gap-1 rounded-md bg-muted p-1' role='tablist' aria-label='Sign-in method'>
          {available.includes('password') && (
            <Button
              type='button'
              size='sm'
              variant={method === 'password' ? 'default' : 'ghost'}
              onClick={() => setMethod('password')}
            >
              Password
            </Button>
          )}
          {available.includes('email-otp') && (
            <Button
              type='button'
              size='sm'
              variant={method === 'email-otp' ? 'default' : 'ghost'}
              onClick={() => setMethod('email-otp')}
            >
              <Mail className='h-4 w-4' /> Email code
            </Button>
          )}
          {available.includes('phone-otp') && (
            <Button
              type='button'
              size='sm'
              variant={method === 'phone-otp' ? 'default' : 'ghost'}
              onClick={() => setMethod('phone-otp')}
            >
              <MessageSquare className='h-4 w-4' /> Phone code
            </Button>
          )}
        </div>
      )}

      {method === 'password' && methods.password ? (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onPasswordSubmit)}
            className={cn('grid gap-3', className)}
            {...props}
          >
            <FormField
              control={form.control}
              name='email'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input placeholder='name@example.com' {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='password'
              render={({ field }) => (
                <FormItem className='relative'>
                  <FormLabel>Password</FormLabel>
                  <FormControl>
                    <PasswordInput placeholder='********' {...field} />
                  </FormControl>
                  <FormMessage />
                  <Link
                    to='/forgot-password'
                    className='absolute inset-e-0 -top-0.5 text-sm font-medium text-muted-foreground hover:opacity-75'
                  >
                    Forgot password?
                  </Link>
                </FormItem>
              )}
            />
            <Button className='mt-2' disabled={isLoading}>
              {isLoading ? <EcoMateLoader size='md' className='text-white dark:text-white' /> : <LogIn />}
              Sign in
            </Button>
          </form>
        </Form>
      ) : (
        <div className={cn('grid gap-3', className)}>
          <div className='grid gap-2'>
            <Label htmlFor='otp-target'>
              {method === 'email-otp' ? 'Email' : 'Phone number'}
            </Label>
            <Input
              id='otp-target'
              type={method === 'email-otp' ? 'email' : 'tel'}
              placeholder={method === 'email-otp' ? 'name@example.com' : '+8801700000000'}
              value={otpTarget}
              onChange={(e) => setOtpTarget(e.target.value)}
            />
          </div>
          <Button className='mt-2' onClick={onSendOtp} disabled={isLoading}>
            {isLoading ? <EcoMateLoader size='md' className='text-white dark:text-white' /> : <Mail />}
            Send code
          </Button>
        </div>
      )}

      {social.length > 0 && (
        <>
          <div className='flex items-center gap-3 text-xs text-muted-foreground'>
            <span className='h-px flex-1 bg-border' />
            Or continue with
            <span className='h-px flex-1 bg-border' />
          </div>
          <div className='grid gap-2'>
            {social.map((provider) => (
              <Button
                key={provider}
                type='button'
                variant='outline'
                disabled={isLoading}
                onClick={() => onSocial(provider)}
              >
                Continue with {SOCIAL_LABELS[provider]}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
