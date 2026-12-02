import { DotsHorizontalIcon } from '@radix-ui/react-icons'
import { type Row } from '@tanstack/react-table'
import { useNavigate } from '@tanstack/react-router'
import { Eye, UserCheck, UserPen, UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuthStore } from '@/stores/auth-store'
import { type UserResponse } from '../api'
import {
  canEditUsers,
  editBlockReason,
  statusChangeBlockReason,
} from '../user-status'
import { useUsers } from './users-provider'

type DataTableRowActionsProps = {
  row: Row<UserResponse>
}

export function DataTableRowActions({ row }: DataTableRowActionsProps) {
  const { setOpen, setCurrentRow } = useUsers()
  const navigate = useNavigate()
  const actor = useAuthStore((s) => s.auth.user)
  const user = row.original

  const canEdit = canEditUsers(actor)
  const editBlocked = editBlockReason(actor, user)
  const statusBlocked = statusChangeBlockReason(actor, user)
  const isInactive = user.status === 'inactive'

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          className='flex h-8 w-8 p-0 data-[state=open]:bg-muted'
        >
          <DotsHorizontalIcon className='h-4 w-4' />
          <span className='sr-only'>Open menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-56'>
        <DropdownMenuItem
          onClick={() =>
            navigate({ to: '/mon/users/$id', params: { id: user.id } })
          }
        >
          View
          <DropdownMenuShortcut>
            <Eye size={16} />
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        {canEdit && (
          <>
            <DropdownMenuItem
              disabled={!!editBlocked}
              onClick={() => {
                setCurrentRow(user)
                setOpen('edit')
              }}
            >
              <span className='flex flex-col'>
                Edit
                {editBlocked && (
                  <span className='text-xs text-muted-foreground'>
                    {editBlocked}
                  </span>
                )}
              </span>
              <DropdownMenuShortcut>
                <UserPen size={16} />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!!statusBlocked}
              onClick={() => {
                setCurrentRow(user)
                setOpen(isInactive ? 'reactivate' : 'deactivate')
              }}
              className={isInactive ? undefined : 'text-red-500!'}
            >
              <span className='flex flex-col'>
                {isInactive ? 'Reactivate' : 'Deactivate'}
                {statusBlocked && (
                  <span className='text-xs text-muted-foreground'>
                    {statusBlocked}
                  </span>
                )}
              </span>
              <DropdownMenuShortcut>
                {isInactive ? <UserCheck size={16} /> : <UserX size={16} />}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
