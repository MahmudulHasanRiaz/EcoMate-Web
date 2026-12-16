import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LoginMethodsCard } from '../login-methods-card'
import { ByoProvidersCard } from '../byo-providers-card'
import { apiClient } from '@/lib/api-client'
import { useLicenseStore } from '@/stores/license-store'

/**
 * Phase 3 login-methods panel (CI #945): the panel queries
 * GET /auth/login-methods/settings + GET /system-settings/smtp.
 * Every settings test that renders this panel must mock those
 * endpoints — an unmocked 404 surfaced as an unhandled AxiosError.
 * The 404 case is also pinned here: the cards must show a graceful
 * error + retry, never an infinite loader or unhandled rejection.
 */
vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
  },
}))

const LOGIN_METHODS_PAYLOAD = {
  settings: {
    password: true,
    social: true,
    emailOtp: false,
    phoneOtp: false,
    twoFactor: false,
  },
  emailConfigured: false,
  smsConfigured: false,
  sms: {
    provider: '',
    senderId: '',
    username: '',
    endpoint: '',
    hasApiKey: false,
    providers: ['mimsms', 'bulksmsbd', 'ummahhostbd', 'automas'],
  },
  socialProviders: [],
  licensed: { emailOtp: true, phoneOtp: true, twoFactor: true },
}

function mockEndpoints() {
  vi.mocked(apiClient.get).mockImplementation((url: string) => {
    if (url === '/auth/login-methods/settings') {
      return Promise.resolve({ data: LOGIN_METHODS_PAYLOAD }) as never
    }
    if (url === '/system-settings/smtp') {
      return Promise.resolve({ data: {} }) as never
    }
    if (url === '/auth-settings') {
      return Promise.resolve({ data: [] }) as never
    }
    return Promise.reject(
      Object.assign(new Error('Request failed with status code 404'), {
        response: { status: 404 },
        config: { url },
      }),
    ) as never
  })
}

async function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <LoginMethodsCard />
      <ByoProvidersCard />
    </QueryClientProvider>,
  )
}

describe('Login methods panel (Phase 3 endpoints mocked)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useLicenseStore.setState({ features: ['*'], loaded: true })
  })

  it('renders method toggles and BYO provider cards from mocked endpoints', async () => {
    mockEndpoints()
    const screen = await renderPanel()
    await expect
      .element(screen.getByText('Login methods', { exact: true }))
      .toBeVisible()
    await expect
      .element(screen.getByText('Email and password', { exact: true }))
      .toBeVisible()
    await expect
      .element(screen.getByText('Email code (OTP)', { exact: true }))
      .toBeVisible()
    await expect
      .element(screen.getByText('Email (SMTP)', { exact: true }))
      .toBeVisible()
    await expect
      .element(screen.getByText('SMS provider', { exact: true }))
      .toBeVisible()
    expect(apiClient.get).toHaveBeenCalledWith(
      '/auth/login-methods/settings',
    )
    expect(apiClient.get).toHaveBeenCalledWith('/system-settings/smtp')
  })

  it('shows a graceful error with retry when the endpoint 404s (old backend)', async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) =>
      Promise.reject(
        Object.assign(new Error('Request failed with status code 404'), {
          response: { status: 404 },
          config: { url },
        }),
      ) as never,
    )
    const screen = await renderPanel()
    await expect
      .element(screen.getByText(/Login methods could not be loaded/))
      .toBeVisible()
    await expect
      .element(screen.getByText(/Provider settings could not be loaded/))
      .first()
      .toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Retry' }).first())
      .toBeVisible()
  })
})
