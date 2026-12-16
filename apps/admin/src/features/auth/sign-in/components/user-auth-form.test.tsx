import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { UserAuthForm } from './user-auth-form'

const navigate = vi.fn()
const setUserMock = vi.fn()
const setSessionStateMock = vi.fn()
const resetMock = vi.fn()

const signInEmail = vi.fn()
const signOut = vi.fn().mockResolvedValue({ data: {}, error: null })
const verifyTotp = vi.fn()
const sendVerificationOtp = vi.fn()
const signInEmailOtp = vi.fn()
const fetchLoginMethodsMock = vi.fn()
const apiGet = vi.fn()

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: () => ({
    auth: {
      setUser: setUserMock,
      setSessionState: setSessionStateMock,
      setAccessToken: vi.fn(),
      reset: resetMock,
    },
  }),
}))

vi.mock('@/lib/better-auth-client', () => ({
  authClient: {
    signIn: { email: (...a: unknown[]) => signInEmail(...a), emailOtp: (...a: unknown[]) => signInEmailOtp(...a), social: vi.fn() },
    signOut: (...a: unknown[]) => signOut(...a),
    twoFactor: { verifyTotp: (...a: unknown[]) => verifyTotp(...a), verifyBackupCode: vi.fn() },
    emailOtp: { sendVerificationOtp: (...a: unknown[]) => sendVerificationOtp(...a) },
    phoneNumber: { sendOtp: vi.fn(), verify: vi.fn() },
  },
}))

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: (...a: unknown[]) => apiGet(...a) },
}))

vi.mock('@/lib/login-methods', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/login-methods')>()
  return { ...actual, fetchLoginMethods: (...a: unknown[]) => fetchLoginMethodsMock(...a) }
})

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    useNavigate: () => navigate,
    Link: ({ children, to, className, ...rest }: {
      children?: React.ReactNode
      to: string
      className?: string
    }) => (
      <a href={to} className={className} {...rest}>
        {children}
      </a>
    ),
  }
})

const PASSWORD_ONLY = {
  password: true, emailOtp: false, phoneOtp: false,
  social: { google: false, github: false, facebook: false },
  twoFactorTotp: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchLoginMethodsMock.mockResolvedValue(PASSWORD_ONLY)
  signInEmail.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  apiGet.mockResolvedValue({
    data: { id: 'u1', email: 'a@b.com', role: 'admin', permissions: ['x'] },
  })
})

describe('UserAuthForm (Better Auth)', () => {
  it('renders email/password and no OTP options by default', async () => {
    const screen = await render(<UserAuthForm />)
    await expect.element(screen.getByRole('textbox', { name: /^Email$/i })).toBeInTheDocument()
    await expect.element(screen.getByLabelText(/^Password$/i)).toBeInTheDocument()
    await expect.element(screen.getByRole('button', { name: /^Sign in$/i })).toBeInTheDocument()
    expect(screen.getByText('Email code').query()).toBeNull()
    expect(screen.getByText('Phone code').query()).toBeNull()
  })

  it('signs in via BA, loads profile, navigates — no access token stored', async () => {
    const screen = await render(<UserAuthForm />)
    await userEvent.fill(screen.getByRole('textbox', { name: /^Email$/i }), 'a@b.com')
    await userEvent.fill(screen.getByLabelText(/^Password$/i), '1234567')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    await vi.waitFor(() => expect(setUserMock).toHaveBeenCalledOnce())
    expect(signInEmail).toHaveBeenCalledWith({ email: 'a@b.com', password: '1234567' })
    expect(setSessionStateMock).toHaveBeenCalledWith('authenticated')
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true }),
    )
  })

  it('rejects a customer account, revokes the BA session, never navigates', async () => {
    apiGet.mockResolvedValue({
      data: { id: 'c1', email: 'cust@b.com', role: 'customer', permissions: [] },
    })
    const screen = await render(<UserAuthForm />)
    await userEvent.fill(screen.getByRole('textbox', { name: /^Email$/i }), 'cust@b.com')
    await userEvent.fill(screen.getByLabelText(/^Password$/i), '1234567')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    await expect
      .element(screen.getByText(/Customer accounts cannot access the admin application/i))
      .toBeInTheDocument()
    expect(signOut).toHaveBeenCalled()
    expect(setUserMock).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('shows the TOTP challenge when BA requires two-factor, then signs in', async () => {
    signInEmail.mockResolvedValue({ data: { twoFactorRedirect: true }, error: null })
    verifyTotp.mockResolvedValue({ data: {}, error: null })
    const screen = await render(<UserAuthForm />)
    await userEvent.fill(screen.getByRole('textbox', { name: /^Email$/i }), 'a@b.com')
    await userEvent.fill(screen.getByLabelText(/^Password$/i), '1234567')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    await expect.element(screen.getByText('Two-factor authentication')).toBeInTheDocument()
    await userEvent.fill(screen.getByLabelText(/Authentication code/i), '123456')
    await userEvent.click(screen.getByRole('button', { name: /^Verify$/i }))

    await vi.waitFor(() => expect(verifyTotp).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true }),
    )
  })

  it('offers email OTP only when enabled, sends and verifies the code', async () => {
    fetchLoginMethodsMock.mockResolvedValue({ ...PASSWORD_ONLY, emailOtp: true })
    sendVerificationOtp.mockResolvedValue({ data: {}, error: null })
    signInEmailOtp.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const screen = await render(<UserAuthForm />)

    await userEvent.click(screen.getByRole('button', { name: /Email code/i }))
    await userEvent.fill(screen.getByLabelText(/^Email$/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send code/i }))

    await expect.element(screen.getByLabelText(/Verification code/i)).toBeInTheDocument()
    expect(sendVerificationOtp).toHaveBeenCalledWith({ email: 'a@b.com', type: 'sign-in' })
    await userEvent.fill(screen.getByLabelText(/Verification code/i), '654321')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    await vi.waitFor(() =>
      expect(signInEmailOtp).toHaveBeenCalledWith({ email: 'a@b.com', otp: '654321' }),
    )
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true }),
    )
  })
})
