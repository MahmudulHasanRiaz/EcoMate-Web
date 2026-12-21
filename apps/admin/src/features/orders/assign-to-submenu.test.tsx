import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AssignToSubmenu, assignSingleOrder } from './assign-to-submenu'
// Source text for the column-visibility guard (same `?raw` pattern as the
// sibling orders-list-filters test — browser mode has no node:fs, and the
// full orders page render is already covered there).
import ordersIndexSource from './index.tsx?raw'

const mockBulkAssign = vi.hoisted(() => vi.fn())

vi.mock('./api', () => ({
  ordersApi: { bulkAssign: mockBulkAssign },
  mediaUrl: (s: string) => s,
}))

const staff = [
  { id: 'u1', firstName: 'Sara', lastName: 'Khan' },
  { id: 'u2', firstName: 'Rahim', lastName: 'Uddin' },
]

async function renderMenu(currentAssigneeId: string | null, onAssign = vi.fn()) {
  const screen = await render(
    <DropdownMenu>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <AssignToSubmenu
          staff={staff}
          currentAssigneeId={currentAssigneeId}
          onAssign={onAssign}
        />
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  await screen.getByRole('button', { name: 'Actions' }).click()
  const subTrigger = screen.getByRole('menuitem', { name: /Assign to\.\.\./ })
  await expect.element(subTrigger).toBeInTheDocument()
  await userEvent.hover(subTrigger)
  return { screen, onAssign }
}

describe('AssignToSubmenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('assigns the clicked staff member', async () => {
    const { screen, onAssign } = await renderMenu(null)
    const item = screen.getByRole('menuitem', { name: 'Rahim Uddin' })
    await expect.element(item).toBeInTheDocument()
    await item.click()
    expect(onAssign).toHaveBeenCalledTimes(1)
    expect(onAssign).toHaveBeenCalledWith('u2')
  })

  it('marks the current assignee disabled and offers Unassign', async () => {
    const { screen, onAssign } = await renderMenu('u1')
    const current = screen.getByRole('menuitem', { name: /Sara Khan/ })
    await expect.element(current).toBeInTheDocument()
    await expect.element(current).toHaveAttribute('aria-disabled', 'true')
    const unassign = screen.getByRole('menuitem', { name: 'Unassign' })
    await expect.element(unassign).toBeInTheDocument()
    await unassign.click()
    expect(onAssign).toHaveBeenCalledTimes(1)
    expect(onAssign).toHaveBeenCalledWith(null)
  })

  it('hides Unassign when the order is unassigned', async () => {
    const { screen } = await renderMenu(null)
    await expect
      .element(screen.getByRole('menuitem', { name: 'Sara Khan' }))
      .toBeInTheDocument()
    await expect
      .element(screen.getByRole('menuitem', { name: 'Unassign' }))
      .not.toBeInTheDocument()
  })
})

describe('assignSingleOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockBulkAssign.mockResolvedValue({ data: { updated: 1, total: 1 } })
  })

  it('calls the bulk-assign endpoint with a single-element id list', async () => {
    await assignSingleOrder('order-1', 'u2')
    expect(mockBulkAssign).toHaveBeenCalledTimes(1)
    expect(mockBulkAssign).toHaveBeenCalledWith(['order-1'], 'u2')
  })

  it('unassigns with a null assignee', async () => {
    await assignSingleOrder('order-1', null)
    expect(mockBulkAssign).toHaveBeenCalledWith(['order-1'], null)
  })
})

describe('orders list Assigned To column (source pin)', () => {
  it('is not breakpoint-hidden in head, cell, or skeleton', () => {
    // No xl-only column remains in the orders list at all.
    expect(ordersIndexSource).not.toContain('xl:table-cell')
    const head = ordersIndexSource.match(
      /<TableHead className='([^']*)'>Assigned To<\/TableHead>/,
    )
    expect(head).not.toBeNull()
    expect(head![1]).not.toContain('hidden')
    const cell = ordersIndexSource.match(
      /<TableCell onClick=\{e => e\.stopPropagation\(\)\} className='([^']*)'>\s*<AssigneeCell/,
    )
    expect(cell).not.toBeNull()
    expect(cell![1]).not.toContain('hidden')
  })

  it('wires the row menu to the single-assign mutation without clearing selection', () => {
    expect(ordersIndexSource).toContain('<AssignToSubmenu')
    expect(ordersIndexSource).toContain(
      'singleAssignMut.mutate({ orderId: o.id, assignedToId })',
    )
    const start = ordersIndexSource.indexOf('const singleAssignMut')
    const end = ordersIndexSource.indexOf('const { data: courierCreds }')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const block = ordersIndexSource.slice(start, end)
    expect(block).toContain("invalidateQueries({ queryKey: ['orders'] })")
    expect(block).not.toContain('setSelected')
  })
})
