'use client'

import { UserCheck, UserX } from 'lucide-react'
import { useUserMutations } from '../hooks'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { type UserResponse } from '../api'

export type UserStatusAction = 'deactivate' | 'reactivate'

type UsersStatusDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow: UserResponse
  action: UserStatusAction
}

/**
 * Confirm for deactivating or reactivating one account. Deactivation is
 * the replacement for deletion: access ends immediately, sessions stop
 * working, but the account and its history are preserved.
 */
export function UsersStatusDialog({
  open,
  onOpenChange,
  currentRow,
  action,
}: UsersStatusDialogProps) {
  const { deactivateUser, reactivateUser } = useUserMutations()
  const mutation = action === 'deactivate' ? deactivateUser : reactivateUser
  const isDeactivate = action === 'deactivate'

  const handleConfirm = () => {
    mutation.mutate(currentRow.id, {
      onSuccess: () => onOpenChange(false),
    })
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      handleConfirm={handleConfirm}
      isLoading={mutation.isPending}
      title={
        <span className={isDeactivate ? 'text-destructive' : undefined}>
          {isDeactivate ? (
            <UserX className='me-1 inline-block stroke-destructive' size={18} />
          ) : (
            <UserCheck className='me-1 inline-block' size={18} />
          )}{' '}
          {isDeactivate ? 'Deactivate User' : 'Reactivate User'}
        </span>
      }
      desc={
        isDeactivate ? (
          <p>
            Deactivate <span className='font-bold'>{currentRow.username}</span>?
            Their access is removed immediately and existing sessions will stop
            working. The account and its history are preserved — you can
            reactivate it later.
          </p>
        ) : (
          <p>
            Reactivate <span className='font-bold'>{currentRow.username}</span>?
            Their access is restored and they must sign in again.
          </p>
        )
      }
      confirmText={isDeactivate ? 'Deactivate' : 'Reactivate'}
      destructive={isDeactivate}
    />
  )
}
