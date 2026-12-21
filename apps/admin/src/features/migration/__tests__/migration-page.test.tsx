import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MigrationPage } from '../migration-index'
import { useAuthStore } from '@/stores/auth-store'

const mockGet = vi.hoisted(() => vi.fn())
const mockPost = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: mockGet,
    post: mockPost,
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

function signInAs(role: string) {
  const auth = useAuthStore.getState().auth
  useAuthStore.setState({
    auth: {
      ...auth,
      user: { id: 'u1', email: 'a@b.c', role, permissions: [] },
    },
  })
}

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MigrationPage />
    </QueryClientProvider>,
  )
}

describe('MigrationPage gates', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPost.mockReset()
  })

  it('non-superadmin sees the restricted card and no API call is made', async () => {
    signInAs('admin')
    renderPage()
    await expect.element(page.getByText('Super Admin only')).toBeInTheDocument()
    expect(mockGet).not.toHaveBeenCalled()
  })

  it('locked licence shows explanation + unlock path, never a dead button', async () => {
    signInAs('superadmin')
    mockGet.mockResolvedValue({
      data: { licensed: false, jobs: [], offers: [] },
    })
    renderPage()
    await expect
      .element(page.getByText('Migration is locked'))
      .toBeInTheDocument()
    await expect
      .element(page.getByText(/contact EcoMate support/i))
      .toBeInTheDocument()
    await expect
      .element(page.getByRole('link', { name: 'Upgrade' }))
      .toHaveAttribute('href', '/license-denied?feature=migration')
    expect(mockGet).toHaveBeenCalledWith('/migration/v1/status')
  })

  it('offer create flow posts the spec session body and shows the URL once', async () => {
    signInAs('superadmin')
    mockGet.mockResolvedValue({
      data: { licensed: true, jobs: [], offers: [], storeName: 'My Store' },
    })
    mockPost.mockResolvedValue({
      data: {
        migration_id: 'm1',
        migration_url:
          'https://shop.example.com/migration/claim#code=ecomig_secret',
        expires_at: new Date(Date.now() + 12 * 3600_000).toISOString(),
        signing_fingerprint: 'ab:cd',
      },
    })
    renderPage()
    await expect
      .element(page.getByText('Send this store'))
      .toBeInTheDocument()

    await userEvent.fill(
      page.getByLabelText('Your password').first(),
      'step-up-pass',
    )
    await userEvent.click(
      page.getByRole('button', { name: 'Create migration link' }),
    )

    await expect
      .element(page.getByText('Copy this link now — it is shown only once'))
      .toBeInTheDocument()
    expect(mockPost).toHaveBeenCalledWith('/migration/v1/sessions', {
      mode: 'replace',
      validity_hours: 12,
      target_kind: 'multi',
      password: 'step-up-pass',
      cutover_pre_approved: false,
    })
    await expect
      .element(page.getByLabelText('Migration URL').first())
      .toHaveValue('https://shop.example.com/migration/claim#code=ecomig_secret')
  })
})
