import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Lock } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { useLicenseStore } from '@/stores/license-store'
import { isLicenceLocked, LICENCE_KEYS, resetLoginMethodsCache } from '@/lib/login-methods'
import { loginMethodsApi, type LoginMethodsSettings } from './api'

type MethodKey = 'password' | 'emailOtp' | 'phoneOtp' | 'social' | 'twoFactor'

/**
 * Pure gating decision for one toggle (unit-tested):
 * - licence-locked micros render locked + upgrade, never a dead switch;
 * - OTP toggles need their BYO provider configured first;
 * - lockout protection: the last enabled method cannot be turned off.
 */
export function toggleGate(
  settings: LoginMethodsSettings,
  key: MethodKey,
  licenceLocked: boolean,
): { disabled: boolean; reason?: string } {
  if (licenceLocked) return { disabled: true, reason: 'locked' }
  if (key === 'emailOtp' && !settings.emailOtp && !settings.configured.smtp) {
    return { disabled: true, reason: 'Configure SMTP below first.' }
  }
  if (key === 'phoneOtp' && !settings.phoneOtp && !settings.configured.sms) {
    return { disabled: true, reason: 'Configure an SMS provider below first.' }
  }
  if (key === 'social' && !settings.social && settings.configured.socialProviders.length === 0) {
    return { disabled: true, reason: 'Configure a social provider first.' }
  }
  const enabledCount = (['password', 'emailOtp', 'phoneOtp', 'social'] as MethodKey[]).filter(
    (k) => settings[k],
  ).length
  if (key !== 'twoFactor' && settings[key] && enabledCount <= 1) {
    return { disabled: true, reason: 'At least one sign-in method must stay on.' }
  }
  return { disabled: false }
}

const ROWS: {
  key: MethodKey
  label: string
  description: string
  licenceKey?: string
  licensedField?: 'emailOtpLogin' | 'phoneOtpLogin' | 'twoFactorAuth'
}[] = [
  { key: 'password', label: 'Email and password', description: 'Sign in with email and password.' },
  {
    key: 'emailOtp',
    label: 'Email code (OTP)',
    description: 'Sign in with a one-time code sent by email. Requires SMTP.',
    licenceKey: LICENCE_KEYS.emailOtpLogin,
    licensedField: 'emailOtpLogin',
  },
  {
    key: 'phoneOtp',
    label: 'Phone code (OTP)',
    description: 'Sign in with a one-time code sent by SMS. Requires an SMS provider.',
    licenceKey: LICENCE_KEYS.phoneOtpLogin,
    licensedField: 'phoneOtpLogin',
  },
  { key: 'social', label: 'Social sign-in', description: 'Google, GitHub and Facebook sign-in.' },
  {
    key: 'twoFactor',
    label: 'Two-factor authentication (TOTP)',
    description: 'Authenticator app codes and backup codes for user accounts. Turning this off disables the challenge for enrolled users too.',
    licenceKey: LICENCE_KEYS.twoFactorAuth,
    licensedField: 'twoFactorAuth',
  },
]

export function LoginMethodsCard() {
  const queryClient = useQueryClient()
  const features = useLicenseStore((s) => s.features)
  const licenceLoaded = useLicenseStore((s) => s.loaded)

  const { data: settings, isLoading, isError, refetch } = useQuery({
    queryKey: ['login-methods-settings'],
    queryFn: () => loginMethodsApi.get().then((r) => r.data),
  })

  const mutation = useMutation({
    mutationFn: (data: Partial<Record<MethodKey, boolean>>) => loginMethodsApi.update(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['login-methods-settings'] })
      resetLoginMethodsCache()
      toast.success('Login methods updated')
    },
    onError: (error: unknown) => {
      const e = error as { response?: { data?: { message?: string } } }
      toast.error(e.response?.data?.message || 'Failed to save login methods')
    },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-lg'>Login methods</CardTitle>
        <CardDescription>
          Choose how users can sign in. At least one method must stay on.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {isError ? (
          <div className='space-y-3 py-2'>
            <p className='text-sm text-muted-foreground'>
              Login methods could not be loaded. The server may still be
              updating — sign-in keeps working with the current settings.
            </p>
            <Button variant='outline' size='sm' onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        ) : isLoading || !settings ? (
          <div className='flex justify-center py-6'>
            <EcoMateLoader size='sm' className='text-muted-foreground' />
          </div>
        ) : (
          ROWS.map((row) => {
            // Grandfather: server-resolved `licensed` wins; the local
            // licence store is only a fallback and never locks before
            // the feature list has loaded.
            const locked = row.licenceKey
              ? row.licensedField
                ? !settings.licensed[row.licensedField]
                : isLicenceLocked(features, licenceLoaded, row.licenceKey)
              : false
            const gate = toggleGate(settings, row.key, locked)
            return (
              <div key={row.key} className='flex items-start justify-between gap-4'>
                <div className='min-w-0 space-y-1'>
                  <Label className='flex items-center gap-2'>
                    {row.label}
                    {locked && (
                      <span className='inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-border'>
                        <Lock className='h-3 w-3' /> Upgrade to unlock
                      </span>
                    )}
                  </Label>
                  <p className='text-xs text-muted-foreground'>{row.description}</p>
                  {!locked && gate.reason && (
                    <p className='text-xs text-amber-600 dark:text-amber-400'>{gate.reason}</p>
                  )}
                </div>
                {locked ? (
                  <Button variant='outline' size='sm' asChild>
                    <a href='/admin/license/activate'>Upgrade</a>
                  </Button>
                ) : (
                  <Switch
                    checked={settings[row.key]}
                    disabled={gate.disabled || mutation.isPending}
                    onCheckedChange={(checked) => mutation.mutate({ [row.key]: checked })}
                    aria-label={`Enable ${row.label}`}
                  />
                )}
              </div>
            )
          })
        )}
      </CardContent>
    </Card>
  )
}
