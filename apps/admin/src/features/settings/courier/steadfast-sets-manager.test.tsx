import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SteadfastSetsManager } from './steadfast-sets-manager'

const state = vi.hoisted(() => ({
  sets: [] as unknown[],
  isLoading: false,
  features: [] as string[],
  loaded: true,
}))

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/dispatch/steadfast-set-picker', () => ({
  useSteadfastSets: () => ({ data: state.sets, isLoading: state.isLoading }),
}))
vi.mock('@/stores/license-store', () => ({
  useLicenseStore: (sel: (s: unknown) => unknown) =>
    sel({
      loaded: state.loaded,
      hasFeature: (key: string) => state.features.includes(key),
    }),
}))

const renderManager = (hasLegacyAccount: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SteadfastSetsManager hasLegacyAccount={hasLegacyAccount} />
    </QueryClientProvider>,
  )

describe('SteadfastSetsManager licence guard', () => {
  beforeEach(() => {
    state.sets = []
    state.isLoading = false
    state.features = []
    state.loaded = true
  })

  it('at-112 leak: legacy account configured + no add-on -> Add is locked, no dialog button', async () => {
    const screen = await renderManager(true)
    await expect
      .element(screen.getByRole('link', { name: /Add Account/ }))
      .toHaveAttribute('href', '/license-denied?feature=multiple_courier_accounts')
    await expect
      .element(screen.getByRole('button', { name: /Add Account/ }))
      .not.toBeInTheDocument()
  })

  it('no legacy account and no sets -> first account may be added without add-on', async () => {
    const screen = await renderManager(false)
    await expect
      .element(screen.getByRole('button', { name: /Add Account/ }))
      .toBeInTheDocument()
  })

  it('never offers Add while sets are loading or licence unverified', async () => {
    state.isLoading = true
    const loading = await renderManager(false)
    await expect
      .element(loading.getByRole('button', { name: /Add Account/ }))
      .not.toBeInTheDocument()
    state.isLoading = false
    state.loaded = false
    state.features = ['multiple_courier_accounts']
    const unverified = await renderManager(false)
    await expect
      .element(unverified.getByRole('button', { name: /Add Account/ }))
      .not.toBeInTheDocument()
  })
})
