import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import {
  CancelHeldOrderDialog,
  isCancelRefundBlocked,
} from './CancelHeldOrderDialog'
import type { QueueItem } from './types'

const heldOrder: QueueItem = {
  id: 'order-1',
  displayId: 'ORD-001',
  customer: null,
  items: [],
  totalItems: 2,
  packingLock: null,
  statusName: 'Packing Hold',
  statusColor: 'amber',
  createdAt: '2025-01-15T00:00:00.000Z',
}

function renderDialog(props: Partial<Parameters<typeof CancelHeldOrderDialog>[0]> = {}) {
  return render(
    <CancelHeldOrderDialog
      order={heldOrder}
      onClose={() => {}}
      onConfirm={() => {}}
      isSubmitting={false}
      canOpenOrderDetail
      {...props}
    />,
  )
}

describe('CancelHeldOrderDialog', () => {
  it('confirms cancellation with the optional note', async () => {
    const onConfirm = vi.fn()
    const ui = await renderDialog({ onConfirm })

    await expect.element(ui.getByText(/reserved stock released/i)).toBeInTheDocument()
    const noteField = ui.container.querySelector('textarea')
    expect(noteField).toBeTruthy()
    await userEvent.fill(noteField!, 'Customer cancelled')
    await userEvent.click(ui.getByRole('button', { name: /Confirm Cancel/ }))

    expect(onConfirm).toHaveBeenCalledWith('Customer cancelled')
  })

  it('shows the refund block in place with a supervisor path', async () => {
    const onOpenOrderDetail = vi.fn()
    const ui = await renderDialog({
      blockedReason:
        'This order has an outstanding paid balance of 1500. Record a refund first.',
      onOpenOrderDetail,
    })

    await expect.element(ui.getByText(/outstanding paid balance/i)).toBeInTheDocument()
    await expect.element(ui.getByRole('button', { name: /Confirm Cancel/ })).toBeDisabled()
    await userEvent.click(ui.getByText(/Open order to refund and cancel/))
    expect(onOpenOrderDetail).toHaveBeenCalledTimes(1)
  })

  it('shows a hand-off message for packing assistants who cannot open order detail', async () => {
    const ui = await renderDialog({
      blockedReason: 'This order has an outstanding paid balance of 1500.',
      canOpenOrderDetail: false,
    })

    await expect.element(ui.getByText(/Ask a supervisor or admin/i)).toBeInTheDocument()
    await expect.element(ui.getByText(/Open order to refund and cancel/)).not.toBeInTheDocument()
  })

  it('disables confirm with a reason for non-held orders', async () => {
    const ui = await renderDialog({
      order: { ...heldOrder, statusName: 'Packed' },
    })

    await expect.element(ui.getByText(/Only Packing Hold orders/i)).toBeInTheDocument()
    await expect.element(ui.getByRole('button', { name: /Confirm Cancel/ })).toBeDisabled()
  })

  it('classifies the backend refund gate by stable code', () => {
    expect(
      isCancelRefundBlocked({
        response: { data: { code: 'CANCEL_REQUIRES_REFUND', message: 'blocked' } },
      }),
    ).toBe(true)
    expect(isCancelRefundBlocked(new Error('network down'))).toBe(false)
  })
})
