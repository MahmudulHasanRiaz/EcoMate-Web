import { useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import type { QueueItem } from './types'

export function isCancelRefundBlocked(error: unknown): boolean {
  const err = error as {
    response?: { data?: { code?: string; message?: string } }
    message?: string
  }
  const code = err?.response?.data?.code
  const message = err?.response?.data?.message || err?.message || ''
  return code === 'CANCEL_REQUIRES_REFUND' || /outstanding paid balance/i.test(message)
}

export function cancelErrorMessage(error: unknown): string {
  const err = error as {
    response?: { data?: { message?: string | string[] } }
    message?: string
  }
  const message = err?.response?.data?.message
  if (Array.isArray(message)) return message.join(', ')
  return message || err?.message || 'Failed to cancel order.'
}

interface Props {
  order: QueueItem
  onClose: () => void
  onConfirm: (note?: string) => void
  isSubmitting: boolean
  blockedReason?: string | null
  canOpenOrderDetail: boolean
  onOpenOrderDetail?: () => void
}

export function CancelHeldOrderDialog({
  order,
  onClose,
  onConfirm,
  isSubmitting,
  blockedReason,
  canOpenOrderDetail,
  onOpenOrderDetail,
}: Props) {
  const [note, setNote] = useState('')
  const notHeldReason =
    order.statusName === 'Packing Hold'
      ? null
      : `Only Packing Hold orders can be cancelled from packing (current: ${order.statusName}).`
  const disabledReason = blockedReason || notHeldReason
  const confirmDisabled = isSubmitting || !!disabledReason

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border bg-white p-5 shadow-2xl dark:bg-zinc-900 dark:border-zinc-800 space-y-4"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Cancel order ${order.displayId}`}
      >
        <div className="flex items-center justify-between border-b pb-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-danger">
            <AlertTriangle className="h-5 w-5" />
            <h2 className="text-base font-bold">Cancel held order</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            aria-label="Close cancel dialog"
          >
            <X className="h-5 w-5 text-zinc-500" />
          </button>
        </div>

        <div className="space-y-3 text-sm text-zinc-700 dark:text-zinc-300">
          <p>
            Cancel order{' '}
            <span className="font-mono font-bold text-zinc-900 dark:text-white">
              {order.displayId}
            </span>
            ? The order will be cancelled and its reserved stock released.
          </p>

          {disabledReason ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 space-y-2">
              <p>{disabledReason}</p>
              {blockedReason && canOpenOrderDetail ? (
                <button
                  type="button"
                  onClick={onOpenOrderDetail}
                  className="font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Open order to refund and cancel
                </button>
              ) : blockedReason ? (
                <p>Ask a supervisor or admin to record the refund and cancel this order.</p>
              ) : null}
            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Note (optional)
            </span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Why is this held order being cancelled?"
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500 bg-transparent text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500"
            />
          </label>
        </div>

        <div className="flex gap-2.5 border-t pt-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="flex-1 rounded-xl border border-zinc-300 dark:border-zinc-700 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => onConfirm(note.trim() || undefined)}
            disabled={confirmDisabled}
            className="flex-1 rounded-xl bg-danger py-2.5 text-xs font-extrabold text-white hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
          >
            {isSubmitting ? (
              <EcoMateLoader size="sm" className='text-white dark:text-white' />
            ) : (
              'Confirm Cancel'
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
