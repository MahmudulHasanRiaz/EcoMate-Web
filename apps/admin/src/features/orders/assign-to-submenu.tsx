import { Check, UserCheck, UserX } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import { ordersApi } from './api'
import { PersonAvatar } from '@/components/person-avatar'

export type AssignStaff = {
  id: string
  firstName?: string
  lastName?: string
  email?: string | null
}

/**
 * Single-order assign rides the existing bulk endpoint with a one-element
 * id list — there is no separate backend route, and none is needed. Kept
 * as its own helper (not the bulk-bar mutation) so assigning from a row
 * menu never clears the bulk selection as a side effect.
 */
export function assignSingleOrder(orderId: string, assignedToId: string | null) {
  return ordersApi.bulkAssign([orderId], assignedToId)
}

/**
 * "Assign to..." submenu for the orders row (three-dot) menu. Staff come
 * from the page's existing /orders/staff/list query; the current assignee
 * is marked with a check and disabled, and Unassign only appears when the
 * order is assigned.
 */
export function AssignToSubmenu({
  staff,
  currentAssigneeId,
  onAssign,
  disabled,
}: {
  staff: AssignStaff[]
  currentAssigneeId: string | null | undefined
  onAssign: (assignedToId: string | null) => void
  disabled?: boolean
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled} className='text-xs cursor-pointer'>
        <UserCheck className='h-3.5 w-3.5 mr-2 text-muted-foreground' />
        Assign to...
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className='min-w-44 rounded-lg border-border/80 shadow-pop'>
        <div className='max-h-72 overflow-y-auto'>
          {staff.length === 0 ? (
            <DropdownMenuItem disabled className='text-xs'>
              No staff available
            </DropdownMenuItem>
          ) : (
            staff.map((s) => {
              const isCurrent = s.id === currentAssigneeId
              const name = `${s.firstName ?? ''} ${s.lastName ?? ''}`.trim() || 'Staff'
              return (
                <DropdownMenuItem
                  key={s.id}
                  disabled={isCurrent || disabled}
                  onClick={() => onAssign(s.id)}
                  className='text-xs cursor-pointer'
                >
                  <PersonAvatar name={name} email={s.email} className='h-5 w-5 shrink-0' fallbackClassName='text-[9px] font-bold' />
                  <span className='flex-1 truncate'>{name}</span>
                  {isCurrent && <Check className='h-3.5 w-3.5 text-primary' />}
                </DropdownMenuItem>
              )
            })
          )}
          {currentAssigneeId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={disabled}
                onClick={() => onAssign(null)}
                className='text-xs cursor-pointer'
              >
                <UserX className='h-3.5 w-3.5 mr-2 text-muted-foreground' />
                Unassign
              </DropdownMenuItem>
            </>
          )}
        </div>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
