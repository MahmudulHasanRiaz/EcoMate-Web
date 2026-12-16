import { useState } from 'react'
import { toast } from 'sonner'
import { Copy, Check, Lock, ShieldCheck } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { PasswordInput } from '@/components/password-input'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { authClient } from '@/lib/better-auth-client'
import { totpSecretFromUri, isLicenceLocked, LICENCE_KEYS } from '@/lib/login-methods'
import { useAuthStore } from '@/stores/auth-store'
import { useLicenseStore } from '@/stores/license-store'

type Stage = 'idle' | 'enrolling' | 'backup-codes'

/**
 * Profile security: TOTP two-factor enrolment (Phase 3).
 * Flow: confirm password → BA `twoFactor.enable` returns totpURI +
 * backup codes → scan QR (or type the secret) → verify a code to
 * activate → save backup codes. Disable and regenerate also require
 * the account password. "Trust this device" is offered at sign-in
 * challenge time (user-auth-form), not here.
 *
 * Licence: locked + upgrade when two_factor_auth is absent from a
 * loaded licence; grandfathered clients resolve open server-side and
 * never see the lock. An already-enrolled user can always disable,
 * even if the licence later lapses (never trap an account).
 */
export function TwoFactorCard() {
  const user = useAuthStore((s) => s.auth.user)
  const features = useLicenseStore((s) => s.features)
  const licenceLoaded = useLicenseStore((s) => s.loaded)
  const [enabled, setEnabled] = useState<boolean>(!!user?.twoFactorEnabled)
  const [stage, setStage] = useState<Stage>('idle')
  const [password, setPassword] = useState('')
  const [totpUri, setTotpUri] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const locked = !enabled && isLicenceLocked(features, licenceLoaded, LICENCE_KEYS.twoFactorAuth)
  const secret = totpSecretFromUri(totpUri)

  async function startEnrol() {
    if (!password) return toast.error('Please enter your password.')
    setBusy(true)
    try {
      const { data, error } = await authClient.twoFactor.enable({ password, method: 'totp' })
      if (error || !data) {
        toast.error(error?.message || 'Could not start setup. Check your password.')
        return
      }
      // method:'totp' above; BA client typing returns a totp|otp union.
      const totp = data as { totpURI: string; backupCodes?: string[] }
      setTotpUri(totp.totpURI)
      setBackupCodes(totp.backupCodes ?? [])
      setStage('enrolling')
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setBusy(false)
    }
  }

  async function verifyEnrol() {
    if (!code.trim()) return toast.error('Please enter the code.')
    setBusy(true)
    try {
      const { error } = await authClient.twoFactor.verifyTotp({ code: code.trim() })
      if (error) {
        toast.error(error.message || 'Invalid code. Please try again.')
        return
      }
      setEnabled(true)
      setStage('backup-codes')
      setCode('')
      toast.success('Two-factor authentication is on')
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setBusy(false)
    }
  }

  async function disable() {
    if (!password) return toast.error('Please enter your password.')
    setBusy(true)
    try {
      const { error } = await authClient.twoFactor.disable({ password })
      if (error) {
        toast.error(error.message || 'Could not turn off two-factor authentication.')
        return
      }
      setEnabled(false)
      setPassword('')
      toast.success('Two-factor authentication is off')
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setBusy(false)
    }
  }

  async function regenerateBackupCodes() {
    if (!password) return toast.error('Please enter your password.')
    setBusy(true)
    try {
      const { data, error } = await authClient.twoFactor.generateBackupCodes({ password })
      if (error || !data) {
        toast.error(error?.message || 'Could not create new backup codes.')
        return
      }
      setBackupCodes(data.backupCodes ?? [])
      setStage('backup-codes')
    } catch {
      toast.error('Network error. Please check your connection.')
    } finally {
      setBusy(false)
    }
  }

  function copyBackupCodes() {
    navigator.clipboard?.writeText(backupCodes.join('\n')).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-lg'>
          <ShieldCheck className='h-5 w-5' />
          Two-factor authentication
          {enabled && (
            <span className='rounded-md bg-green-50 dark:bg-green-950 px-2 py-0.5 text-xs font-medium text-green-700 dark:text-green-300 ring-1 ring-inset ring-green-600/20'>
              On
            </span>
          )}
          {locked && (
            <span className='inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-border'>
              <Lock className='h-3 w-3' /> Upgrade to unlock
            </span>
          )}
        </CardTitle>
        <CardDescription>
          Add an authenticator app code on top of your password when you sign in.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {locked ? (
          <Button variant='outline' asChild>
            <a href='/admin/license/activate'>Upgrade</a>
          </Button>
        ) : stage === 'backup-codes' ? (
          <div className='space-y-3'>
            <p className='text-sm text-muted-foreground'>
              Save these backup codes somewhere safe. Each code works once if you
              lose your authenticator app. They will not be shown again.
            </p>
            <div className='grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-sm'>
              {backupCodes.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
            <div className='flex flex-wrap gap-2'>
              <Button variant='outline' onClick={copyBackupCodes}>
                {copied ? <Check className='h-4 w-4' /> : <Copy className='h-4 w-4' />}
                Copy backup codes
              </Button>
              <Button onClick={() => { setStage('idle'); setPassword('') }}>Done</Button>
            </div>
          </div>
        ) : stage === 'enrolling' ? (
          <div className='space-y-4'>
            <p className='text-sm text-muted-foreground'>
              Scan this code with your authenticator app, then enter the 6-digit
              code it shows.
            </p>
            <div className='flex flex-wrap items-start gap-4'>
              <div className='rounded-md bg-white p-3 ring-1 ring-border'>
                <QRCodeSVG value={totpUri} size={160} />
              </div>
              <div className='min-w-0 space-y-2'>
                <Label>Secret key</Label>
                <p className='break-all font-mono text-xs text-muted-foreground'>{secret}</p>
                <p className='text-xs text-muted-foreground'>
                  Type this key into the app if you cannot scan the code.
                </p>
              </div>
            </div>
            <div className='grid max-w-xs gap-2'>
              <Label htmlFor='totp-enrol-code'>Authentication code</Label>
              <Input
                id='totp-enrol-code'
                inputMode='numeric'
                autoComplete='one-time-code'
                placeholder='123456'
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
              />
            </div>
            <div className='flex flex-wrap gap-2'>
              <Button onClick={verifyEnrol} disabled={busy}>
                {busy ? <EcoMateLoader size='sm' className='text-white dark:text-white' /> : null}
                Verify and turn on
              </Button>
              <Button variant='outline' onClick={() => setStage('idle')} disabled={busy}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className='space-y-4'>
            <div className='grid max-w-xs gap-2'>
              <Label htmlFor='totp-password'>Your password</Label>
              <PasswordInput
                id='totp-password'
                placeholder='********'
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {enabled ? (
              <div className='flex flex-wrap gap-2'>
                <Button variant='outline' onClick={regenerateBackupCodes} disabled={busy}>
                  New backup codes
                </Button>
                <Button variant='destructive' onClick={disable} disabled={busy}>
                  Turn off two-factor authentication
                </Button>
              </div>
            ) : (
              <Button onClick={startEnrol} disabled={busy}>
                {busy ? <EcoMateLoader size='sm' className='text-white dark:text-white' /> : null}
                Set up authenticator app
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
