/**
 * Login methods — which sign-in options this deployment offers.
 *
 * Source of truth is the backend (Admin Settings → Login methods, BYO
 * provider config, licence). The sign-in surfaces only ever *render* what
 * the backend says is enabled AND configured; they never invent an option.
 *
 * Backend contract (Phase 3 WS-B login-methods.controller):
 *   GET /api/auth/login-methods   (public, no auth)
 *   -> {
 *        password: boolean,
 *        emailOtp: boolean,        // enabled + SMTP configured + licensed
 *        phoneOtp: boolean,        // enabled + SMS configured + licensed
 *        social: [{ id: 'google'|'github'|'facebook', label }], // configured only
 *        twoFactor: boolean,       // TOTP enrolment/challenge available
 *      }
 *
 * Fail-safe default (endpoint missing / network error / old backend during
 * the dual-acceptance window): password + social, no OTP. That is exactly
 * today's behaviour, so a frontend deploy ahead of the backend can never
 * lock anyone out or offer a method that cannot work.
 */

export type SocialProviderId = 'google' | 'github' | 'facebook'

export interface LoginMethods {
  password: boolean
  emailOtp: boolean
  phoneOtp: boolean
  social: Record<SocialProviderId, boolean>
  twoFactorTotp: boolean
}

export const DEFAULT_LOGIN_METHODS: LoginMethods = {
  password: true,
  emailOtp: false,
  phoneOtp: false,
  social: { google: true, github: true, facebook: true },
  twoFactorTotp: false,
}

const SOCIAL_IDS: SocialProviderId[] = ['google', 'github', 'facebook']

/** Normalise an untrusted payload; anything absent falls back to defaults. */
export function normaliseLoginMethods(raw: unknown): LoginMethods {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_LOGIN_METHODS }
  const r = raw as Record<string, unknown>
  // Backend shape: social is an array of configured providers
  // [{id,label}]; only listed providers are offered. A boolean-map
  // shape is also tolerated. Absent social key = fail-safe defaults.
  const social = { ...DEFAULT_LOGIN_METHODS.social }
  if (Array.isArray(r.social)) {
    for (const id of SOCIAL_IDS) social[id] = false
    for (const entry of r.social) {
      const id =
        typeof entry === 'string'
          ? entry
          : entry && typeof entry === 'object'
            ? (entry as Record<string, unknown>).id
            : null
      if (typeof id === 'string' && (SOCIAL_IDS as string[]).includes(id)) {
        social[id as SocialProviderId] = true
      }
    }
  } else if (r.social && typeof r.social === 'object') {
    const socialRaw = r.social as Record<string, unknown>
    for (const id of SOCIAL_IDS) {
      if (typeof socialRaw[id] === 'boolean') social[id] = socialRaw[id] as boolean
    }
  }
  const methods: LoginMethods = {
    password: typeof r.password === 'boolean' ? r.password : true,
    emailOtp: r.emailOtp === true,
    phoneOtp: r.phoneOtp === true,
    social,
    twoFactorTotp: r.twoFactor === true || r.twoFactorTotp === true,
  }
  // Lockout protection, client side too: a payload that disables every
  // method is treated as broken and password sign-in stays available.
  // The backend enforces the same rule on save (422 LAST_LOGIN_METHOD).
  if (!hasAnyMethod(methods)) methods.password = true
  return methods
}

export function hasAnyMethod(m: LoginMethods): boolean {
  return (
    m.password ||
    m.emailOtp ||
    m.phoneOtp ||
    SOCIAL_IDS.some((id) => m.social[id])
  )
}

export function enabledSocialProviders(m: LoginMethods): SocialProviderId[] {
  return SOCIAL_IDS.filter((id) => m.social[id])
}

export type SignInMethod = 'password' | 'email-otp' | 'phone-otp'

/** Methods the credential form may offer, in display order. */
export function availableSignInMethods(m: LoginMethods): SignInMethod[] {
  const out: SignInMethod[] = []
  if (m.password) out.push('password')
  if (m.emailOtp) out.push('email-otp')
  if (m.phoneOtp) out.push('phone-otp')
  return out
}

function apiBase(): string {
  return import.meta.env.VITE_API_URL || '/api'
}

let cached: Promise<LoginMethods> | null = null

/**
 * Fetch (and cache for the tab) the public login-methods payload.
 * Never throws: any failure resolves to the fail-safe defaults.
 */
export function fetchLoginMethods(force = false): Promise<LoginMethods> {
  if (!cached || force) {
    cached = fetch(`${apiBase()}/auth/login-methods`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        if (!res.ok) return { ...DEFAULT_LOGIN_METHODS }
        return normaliseLoginMethods(await res.json().catch(() => null))
      })
      .catch(() => ({ ...DEFAULT_LOGIN_METHODS }))
  }
  return cached
}

/** Test seam / after a settings save in the same tab. */
export function resetLoginMethodsCache() {
  cached = null
}

/**
 * Licence gate for auth micros (two_factor_auth / email_otp_login /
 * phone_otp_login). Grandfather rule: existing clients keep these open —
 * the backend licence resolver already returns the keys for grandfathered
 * licences, so "locked" is only ever shown when the licence feature list
 * has actually loaded AND the key is absent. Before load (or with the
 * '*' wildcard) everything renders open, never a locked flash.
 */
export function isLicenceLocked(
  features: string[],
  loaded: boolean,
  key: string,
): boolean {
  if (!loaded) return false
  if (features.includes('*')) return false
  return !features.includes(key)
}

export const LICENCE_KEYS = {
  twoFactorAuth: 'two_factor_auth',
  emailOtpLogin: 'email_otp_login',
  phoneOtpLogin: 'phone_otp_login',
} as const

/** Extract the base32 secret from an otpauth:// URI for manual entry. */
export function totpSecretFromUri(uri: string): string {
  try {
    const url = new URL(uri)
    return url.searchParams.get('secret') ?? ''
  } catch {
    const match = /[?&]secret=([^&]+)/.exec(uri)
    return match ? decodeURIComponent(match[1]) : ''
  }
}

/**
 * Normalize a BD phone to the exact +8801... form the backend stores
 * and the phone-OTP plugin matches. Accepts 01..., 8801..., +8801...
 * (spaces/dashes ignored). Returns the trimmed input unchanged when it
 * is not a recognisable BD mobile, so the backend validator answers.
 */
export function normalizeBdPhone(input: string): string {
  const digits = input.replace(/[^\d]/g, '')
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`
  return input.trim()
}
