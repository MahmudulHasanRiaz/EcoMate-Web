import { apiClient } from '@/lib/api-client'

export interface AuthProviderResponse {
  id: string
  providerName: string
  isEnabled: boolean
  clientId: string
  clientSecret: string
}

export const authSettingsApi = {
  list: () => apiClient.get<AuthProviderResponse[]>('/auth-settings'),
  upsert: (provider: string, data: { isEnabled?: boolean; clientId?: string; clientSecret?: string }) =>
    apiClient.put<AuthProviderResponse>(`/auth-settings/${provider}`, data),
}

/**
 * Phase 3 login-methods + BYO provider config, adapted to the actual
 * backend contract:
 *   GET/PUT /auth/login-methods/settings  (toggles + BYO SMS)
 *   POST    /auth/login-methods/settings/sms/test
 *   GET/PUT /system-settings/smtp + POST /system-settings/smtp/test
 *     (the pre-existing SMTP settings; test = connection verify)
 * Secrets are write-only: GET returns masked presence only; sending an
 * empty secret field means "keep the stored one".
 */
export interface LoginMethodsSettings {
  password: boolean
  emailOtp: boolean
  phoneOtp: boolean
  social: boolean
  twoFactor: boolean
  configured: {
    smtp: boolean
    sms: boolean
    socialProviders: string[]
  }
  licensed: {
    twoFactorAuth: boolean
    emailOtpLogin: boolean
    phoneOtpLogin: boolean
  }
}

interface BackendLoginMethodsSettings {
  settings: {
    password: boolean
    social: boolean
    emailOtp: boolean
    phoneOtp: boolean
    twoFactor: boolean
  }
  emailConfigured: boolean
  smsConfigured: boolean
  sms: {
    provider: string
    senderId: string
    username: string
    endpoint: string
    apiKey: string
    hasApiKey: boolean
    providers: string[]
  }
  socialProviders?: string[]
  licensed: { emailOtp: boolean; phoneOtp: boolean; twoFactor: boolean }
}

function mapSettings(data: BackendLoginMethodsSettings): LoginMethodsSettings {
  return {
    password: true,
    emailOtp: data.settings.emailOtp,
    phoneOtp: data.settings.phoneOtp,
    social: data.settings.social,
    twoFactor: data.settings.twoFactor,
    configured: {
      smtp: data.emailConfigured,
      sms: data.smsConfigured,
      socialProviders: data.socialProviders ?? [],
    },
    licensed: {
      twoFactorAuth: data.licensed.twoFactor,
      emailOtpLogin: data.licensed.emailOtp,
      phoneOtpLogin: data.licensed.phoneOtp,
    },
  }
}

export interface SmtpSettings {
  host: string
  port: number
  secure: boolean
  username: string
  fromEmail: string
  fromName: string
  hasPassword: boolean
}

export interface SmsSettings {
  provider: string
  senderId: string
  /** MiMSMS panel login email. */
  username: string
  /** Automas API endpoint (copied from the Automas panel). */
  endpoint: string
  hasApiKey: boolean
}

export const loginMethodsApi = {
  get: async () => {
    const r = await apiClient.get<BackendLoginMethodsSettings>(
      '/auth/login-methods/settings',
    )
    return { ...r, data: mapSettings(r.data) }
  },
  update: async (
    data: Partial<
      Pick<
        LoginMethodsSettings,
        'password' | 'emailOtp' | 'phoneOtp' | 'social' | 'twoFactor'
      >
    >,
  ) => {
    const r = await apiClient.put<BackendLoginMethodsSettings>(
      '/auth/login-methods/settings',
      { settings: data },
    )
    return { ...r, data: mapSettings(r.data) }
  },
  getSmtp: async () => {
    const r = await apiClient.get<Record<string, string>>(
      '/system-settings/smtp',
    )
    const map = r.data ?? {}
    const data: SmtpSettings = {
      host: map.smtp_host ?? '',
      port: Number(map.smtp_port) || 587,
      secure: map.smtp_port === '465',
      username: map.smtp_user ?? '',
      fromEmail: map.smtp_from_email ?? '',
      fromName: map.smtp_from_name ?? '',
      hasPassword: !!map.smtp_pass,
    }
    return { ...r, data }
  },
  updateSmtp: (data: Partial<SmtpSettings> & { password?: string }) =>
    apiClient.put('/system-settings/smtp', {
      ...(data.host !== undefined ? { smtp_host: data.host } : {}),
      ...(data.port !== undefined
        ? { smtp_port: String(data.secure ? 465 : data.port) }
        : {}),
      ...(data.username !== undefined ? { smtp_user: data.username } : {}),
      // Only send a freshly typed password — the stored one is masked
      // on read and must never be written back over itself.
      ...(data.password ? { smtp_pass: data.password } : {}),
      ...(data.fromEmail !== undefined
        ? { smtp_from_email: data.fromEmail }
        : {}),
      ...(data.fromName !== undefined ? { smtp_from_name: data.fromName } : {}),
    }),
  // Existing backend test verifies the SMTP connection (no mail sent).
  testSmtp: () => apiClient.post('/system-settings/smtp/test'),
  getSms: async () => {
    const r = await apiClient.get<BackendLoginMethodsSettings>(
      '/auth/login-methods/settings',
    )
    const sms = r.data.sms
    const data: SmsSettings = {
      provider: sms.provider ?? '',
      senderId: sms.senderId ?? '',
      username: sms.username ?? '',
      endpoint: sms.endpoint ?? '',
      hasApiKey: !!sms.hasApiKey,
    }
    return { ...r, data }
  },
  updateSms: (data: Partial<SmsSettings> & { apiKey?: string }) =>
    apiClient.put('/auth/login-methods/settings', {
      sms: {
        ...(data.provider !== undefined ? { provider: data.provider } : {}),
        ...(data.senderId !== undefined ? { senderId: data.senderId } : {}),
        ...(data.username !== undefined ? { username: data.username } : {}),
        ...(data.endpoint !== undefined ? { endpoint: data.endpoint } : {}),
        ...(data.apiKey ? { apiKey: data.apiKey } : {}),
      },
    }),
  testSms: (to: string) =>
    apiClient.post('/auth/login-methods/settings/sms/test', { to }),
}

/** Known SMS providers only (MT list, Boss Q-C4 final) — BYO credentials,
 *  no custom HTTP gateway. UmmahHostBD is docs-pending in MT and cannot
 *  send yet. */
export const SMS_PROVIDERS = [
  { key: 'mimsms', label: 'MiMSMS' },
  { key: 'bulksmsbd', label: 'BulkSMSBD' },
  { key: 'ummahhostbd', label: 'UmmahHostBD (coming soon)' },
  { key: 'automas', label: 'Automas' },
] as const
