import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { loginMethodsApi, SMS_PROVIDERS } from './api'

/**
 * BYO provider config (Q-C5 SMTP own config like SMS; Q-C4 known SMS
 * providers only — MT list, no custom HTTP gateway). Same card/input patterns as the
 * existing social OAuth cards on this page. Secrets are write-only:
 * the server returns only `hasPassword` / `hasApiKey`; an empty secret
 * field on save means "keep the stored one".
 */
export function ByoProvidersCard() {
  const queryClient = useQueryClient()
  const [smtp, setSmtp] = useState({
    host: '', port: 587, secure: false, username: '', password: '',
    fromEmail: '', fromName: '', hasPassword: false,
  })
  const [sms, setSms] = useState({
    provider: 'bulksmsbd', senderId: '', apiKey: '', username: '',
    endpoint: '', hasApiKey: false,
  })
  const [testPhone, setTestPhone] = useState('')
  const hydratedRef = useRef(false)

  const smtpQuery = useQuery({
    queryKey: ['auth-settings-smtp'],
    queryFn: () => loginMethodsApi.getSmtp().then((r) => r.data),
  })
  const smsQuery = useQuery({
    queryKey: ['auth-settings-sms'],
    queryFn: () => loginMethodsApi.getSms().then((r) => r.data),
  })

  useEffect(() => {
    if (hydratedRef.current) return
    if (smtpQuery.data && smsQuery.data) {
      hydratedRef.current = true
      setSmtp((p) => ({ ...p, ...smtpQuery.data, password: '' }))
      setSms((p) => ({
        ...p,
        provider: smsQuery.data.provider || 'bulksmsbd',
        senderId: smsQuery.data.senderId || '',
        username: smsQuery.data.username || '',
        endpoint: smsQuery.data.endpoint || '',
        hasApiKey: smsQuery.data.hasApiKey,
      }))
    }
  }, [smtpQuery.data, smsQuery.data])

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['auth-settings-smtp'] })
    queryClient.invalidateQueries({ queryKey: ['auth-settings-sms'] })
    queryClient.invalidateQueries({ queryKey: ['login-methods-settings'] })
  }

  const saveSmtp = useMutation({
    mutationFn: () =>
      loginMethodsApi.updateSmtp({
        host: smtp.host, port: smtp.port, secure: smtp.secure,
        username: smtp.username, fromEmail: smtp.fromEmail, fromName: smtp.fromName,
        ...(smtp.password ? { password: smtp.password } : {}),
      }),
    onSuccess: () => { invalidate(); toast.success('SMTP settings saved') },
    onError: () => toast.error('Failed to save SMTP settings'),
  })
  const saveSms = useMutation({
    mutationFn: () =>
      loginMethodsApi.updateSms({
        provider: sms.provider, senderId: sms.senderId,
        username: sms.username, endpoint: sms.endpoint,
        ...(sms.apiKey ? { apiKey: sms.apiKey } : {}),
      }),
    onSuccess: () => { invalidate(); toast.success('SMS settings saved') },
    onError: () => toast.error('Failed to save SMS settings'),
  })
  const testSmtp = useMutation({
    mutationFn: () => loginMethodsApi.testSmtp(),
    onSuccess: () => toast.success('SMTP connection verified'),
    onError: () => toast.error('SMTP connection failed. Check the SMTP settings.'),
  })
  const testSms = useMutation({
    mutationFn: () => loginMethodsApi.testSms(testPhone),
    onSuccess: () => toast.success('Test SMS sent'),
    onError: () => toast.error('Test SMS failed. Check the SMS settings.'),
  })

  const loading = smtpQuery.isLoading || smsQuery.isLoading
  const loadError = smtpQuery.isError || smsQuery.isError
  const retryLoad = () => {
    smtpQuery.refetch()
    smsQuery.refetch()
  }
  const errorBlock = (
    <div className='space-y-3 py-2'>
      <p className='text-sm text-muted-foreground'>
        Provider settings could not be loaded. The server may still be
        updating — existing configuration is unchanged.
      </p>
      <Button variant='outline' size='sm' onClick={retryLoad}>
        Retry
      </Button>
    </div>
  )

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>Email (SMTP)</CardTitle>
          <CardDescription>
            Your own SMTP server sends sign-in codes and password emails.
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          {loadError ? (
            errorBlock
          ) : loading ? (
            <div className='flex justify-center py-6'><EcoMateLoader size='sm' className='text-muted-foreground' /></div>
          ) : (
            <>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-host'>Host</Label>
                  <Input id='smtp-host' value={smtp.host} placeholder='smtp.example.com'
                    onChange={(e) => setSmtp({ ...smtp, host: e.target.value })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-port'>Port</Label>
                  <Input id='smtp-port' type='number' value={smtp.port}
                    onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) || 587 })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-username'>Username</Label>
                  <Input id='smtp-username' value={smtp.username}
                    onChange={(e) => setSmtp({ ...smtp, username: e.target.value })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-password'>Password</Label>
                  <Input id='smtp-password' type='password' value={smtp.password}
                    placeholder={smtp.hasPassword ? 'Saved — leave empty to keep' : 'Enter password'}
                    onChange={(e) => setSmtp({ ...smtp, password: e.target.value })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-from-email'>From email</Label>
                  <Input id='smtp-from-email' type='email' value={smtp.fromEmail} placeholder='no-reply@example.com'
                    onChange={(e) => setSmtp({ ...smtp, fromEmail: e.target.value })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='smtp-from-name'>From name</Label>
                  <Input id='smtp-from-name' value={smtp.fromName}
                    onChange={(e) => setSmtp({ ...smtp, fromName: e.target.value })} />
                </div>
              </div>
              <div className='flex items-center justify-between gap-4'>
                <Label htmlFor='smtp-secure'>Secure connection (SSL/TLS)</Label>
                <Switch id='smtp-secure' checked={smtp.secure}
                  onCheckedChange={(v) => setSmtp({ ...smtp, secure: v })}
                  aria-label='Secure connection' />
              </div>
              <div className='flex flex-wrap gap-2'>
                <Button onClick={() => saveSmtp.mutate()} disabled={saveSmtp.isPending}>
                  Save SMTP settings
                </Button>
              </div>
              <div className='flex flex-wrap gap-2'>
                <Button variant='outline' disabled={testSmtp.isPending}
                  onClick={() => testSmtp.mutate()}>
                  Test SMTP connection
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>SMS provider</CardTitle>
          <CardDescription>
            Your own SMS account sends phone sign-in codes.
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          {loadError ? (
            errorBlock
          ) : loading ? (
            <div className='flex justify-center py-6'><EcoMateLoader size='sm' className='text-muted-foreground' /></div>
          ) : (
            <>
              <div className='space-y-2'>
                <Label>Provider</Label>
                <Select value={sms.provider} onValueChange={(v) => setSms({ ...sms, provider: v })}>
                  <SelectTrigger aria-label='SMS provider'><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SMS_PROVIDERS.map((p) => (
                      <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label htmlFor='sms-sender'>Sender ID</Label>
                  <Input id='sms-sender' value={sms.senderId}
                    onChange={(e) => setSms({ ...sms, senderId: e.target.value })} />
                </div>
                <div className='space-y-2'>
                  <Label htmlFor='sms-api-key'>API key</Label>
                  <Input id='sms-api-key' type='password' value={sms.apiKey}
                    placeholder={sms.hasApiKey ? 'Saved — leave empty to keep' : 'Enter API key'}
                    onChange={(e) => setSms({ ...sms, apiKey: e.target.value })} />
                </div>
                {sms.provider === 'mimsms' && (
                  <div className='space-y-2'>
                    <Label htmlFor='sms-username'>MiMSMS panel email</Label>
                    <Input id='sms-username' type='email' value={sms.username}
                      placeholder='you@example.com'
                      onChange={(e) => setSms({ ...sms, username: e.target.value })} />
                  </div>
                )}
                {sms.provider === 'automas' && (
                  <div className='space-y-2'>
                    <Label htmlFor='sms-endpoint'>Automas API endpoint</Label>
                    <Input id='sms-endpoint' value={sms.endpoint}
                      placeholder='Copy the API URL from your Automas panel'
                      onChange={(e) => setSms({ ...sms, endpoint: e.target.value })} />
                  </div>
                )}
                {sms.provider === 'ummahhostbd' && (
                  <p className='text-xs text-muted-foreground'>
                    UmmahHostBD sending is not available yet. Choose another provider to enable phone codes.
                  </p>
                )}
              </div>
              <div className='flex flex-wrap gap-2'>
                <Button onClick={() => saveSms.mutate()} disabled={saveSms.isPending}>
                  Save SMS settings
                </Button>
              </div>
              <div className='flex flex-wrap gap-2'>
                <Input className='min-w-0 flex-1' type='tel' value={testPhone}
                  placeholder='Send a test SMS to'
                  onChange={(e) => setTestPhone(e.target.value)} />
                <Button variant='outline' disabled={!testPhone || testSms.isPending}
                  onClick={() => testSms.mutate()}>
                  Send test SMS
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </>
  )
}
