import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { userEvent } from 'vitest/browser'
import { type UserResponse } from '../api'
import { UsersStatusDialog } from './users-status-dialog'

const { deactivateMutate, reactivateMutate } = vi.hoisted(() => ({
  deactivateMutate: vi.fn(),
  reactivateMutate: vi.fn(),
}))

vi.mock('../hooks', () => ({
  useUserMutations: () => ({
    deactivateUser: { mutate: deactivateMutate, isPending: false },
    reactivateUser: { mutate: reactivateMutate, isPending: false },
  }),
}))

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

function wrap(ui: React.ReactElement) {
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  )
}

const MOCK_USER: UserResponse = {
  id: 'user-status-test',
  firstName: 'John',
  lastName: 'Doe',
  username: 'john_doe',
  email: 'johndoe@example.com',
  phoneNumber: '+959123456789',
  status: 'active',
  role: 'employee',
  createdAt: '2026-01-01',
  updatedAt: '2026-02-02',
}

describe('UsersStatusDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('deactivate states access ends immediately, sessions stop, history is preserved', async () => {
    const { getByText, getByRole } = await wrap(
      <UsersStatusDialog
        open
        onOpenChange={vi.fn()}
        currentRow={MOCK_USER}
        action='deactivate'
      />
    )

    await expect
      .element(getByText(/access is removed immediately/i))
      .toBeInTheDocument()
    await expect
      .element(getByText(/existing sessions will stop working/i))
      .toBeInTheDocument()
    await expect
      .element(getByText(/account and its history are preserved/i))
      .toBeInTheDocument()
    await expect
      .element(getByRole('button', { name: /Deactivate/i }))
      .toBeInTheDocument()
  })

  it('confirming deactivate calls the deactivate mutation for that user', async () => {
    const { getByRole } = await wrap(
      <UsersStatusDialog
        open
        onOpenChange={vi.fn()}
        currentRow={MOCK_USER}
        action='deactivate'
      />
    )

    await userEvent.click(getByRole('button', { name: /Deactivate/i }))

    expect(deactivateMutate).toHaveBeenCalledOnce()
    expect(deactivateMutate.mock.calls[0][0]).toBe(MOCK_USER.id)
    expect(reactivateMutate).not.toHaveBeenCalled()
  })

  it('reactivate states access is restored and the user must sign in again', async () => {
    const { getByText, getByRole } = await wrap(
      <UsersStatusDialog
        open
        onOpenChange={vi.fn()}
        currentRow={{ ...MOCK_USER, status: 'inactive' }}
        action='reactivate'
      />
    )

    await expect
      .element(getByText(/access is restored/i))
      .toBeInTheDocument()
    await expect
      .element(getByText(/must sign in again/i))
      .toBeInTheDocument()

    await userEvent.click(getByRole('button', { name: /Reactivate/i }))

    expect(reactivateMutate).toHaveBeenCalledOnce()
    expect(reactivateMutate.mock.calls[0][0]).toBe(MOCK_USER.id)
    expect(deactivateMutate).not.toHaveBeenCalled()
  })
})
