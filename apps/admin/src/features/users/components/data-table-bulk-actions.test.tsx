import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { type Table } from '@tanstack/react-table'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuthStore } from '@/stores/auth-store'
import { type UserResponse } from '../api'
import { DataTableBulkActions } from './data-table-bulk-actions'

const { bulkMutate } = vi.hoisted(() => ({ bulkMutate: vi.fn() }))

vi.mock('../hooks', () => ({
  useUserMutations: () => ({
    bulkUpdateUsers: { mutate: bulkMutate, isPending: false },
  }),
}))

function makeTable(ids: string[]) {
  const resetRowSelection = vi.fn()
  const rows = ids.map((id) => ({ original: { id } as UserResponse }))
  const table = {
    getFilteredSelectedRowModel: () => ({ rows }),
    resetRowSelection,
  } as unknown as Table<UserResponse>
  return { table, resetRowSelection }
}

function setActor(permissions: string[], role = 'admin') {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 'actor-1', email: 'a@example.com', role, permissions },
    },
  }))
}

describe('DataTableBulkActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActor(['edit_users'])
  })

  it('deactivate calls the real bulk update with selected ids and inactive status', async () => {
    const { table } = makeTable(['u1', 'u2'])
    const { getByRole } = await render(
      <TooltipProvider>
        <DataTableBulkActions table={table} />
      </TooltipProvider>
    )

    await userEvent.click(
      getByRole('button', { name: /Deactivate selected users/i })
    )

    expect(bulkMutate).toHaveBeenCalledOnce()
    expect(bulkMutate.mock.calls[0][0]).toEqual({
      ids: ['u1', 'u2'],
      status: 'inactive',
    })
  })

  it('activate calls the real bulk update with active status', async () => {
    const { table } = makeTable(['u3'])
    const { getByRole } = await render(
      <TooltipProvider>
        <DataTableBulkActions table={table} />
      </TooltipProvider>
    )

    await userEvent.click(
      getByRole('button', { name: 'Activate selected users', exact: true })
    )

    expect(bulkMutate).toHaveBeenCalledOnce()
    expect(bulkMutate.mock.calls[0][0]).toEqual({
      ids: ['u3'],
      status: 'active',
    })
  })

  it('offers no bulk actions without edit_users', async () => {
    setActor(['view_users'], 'employee')
    const { table } = makeTable(['u1'])
    const { getByRole } = await render(
      <TooltipProvider>
        <DataTableBulkActions table={table} />
      </TooltipProvider>
    )

    await expect
      .element(getByRole('button', { name: /Deactivate selected users/i }))
      .not.toBeInTheDocument()
  })
})
