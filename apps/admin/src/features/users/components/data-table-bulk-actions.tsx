import { type Table } from '@tanstack/react-table'
import { UserCheck, UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { DataTableBulkActions as BulkActionsToolbar } from '@/components/data-table'
import { useAuthStore } from '@/stores/auth-store'
import { type UserResponse } from '../api'
import { useUserMutations } from '../hooks'
import { canEditUsers } from '../user-status'

type DataTableBulkActionsProps<TData> = {
  table: Table<TData>
}

export function DataTableBulkActions<TData>({
  table,
}: DataTableBulkActionsProps<TData>) {
  const actor = useAuthStore((s) => s.auth.user)
  const { bulkUpdateUsers } = useUserMutations()

  // Bulk status changes need edit_users; without it there is nothing to
  // offer here (the backend would reject the write anyway).
  if (!canEditUsers(actor)) return null

  const handleBulkStatusChange = (status: 'active' | 'inactive') => {
    const ids = table
      .getFilteredSelectedRowModel()
      .rows.map((row) => (row.original as UserResponse).id)
    if (ids.length === 0) return
    bulkUpdateUsers.mutate(
      { ids, status },
      {
        // Selection clears only once the real result is in — the hook's
        // toast reports the backend's updated/skipped counts truthfully.
        onSuccess: () => table.resetRowSelection(),
      }
    )
  }

  return (
    <BulkActionsToolbar table={table} entityName='user'>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant='outline'
            size='icon'
            onClick={() => handleBulkStatusChange('active')}
            disabled={bulkUpdateUsers.isPending}
            className='size-8'
            aria-label='Activate selected users'
            title='Activate selected users'
          >
            <UserCheck />
            <span className='sr-only'>Activate selected users</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>Activate selected users</p>
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant='outline'
            size='icon'
            onClick={() => handleBulkStatusChange('inactive')}
            disabled={bulkUpdateUsers.isPending}
            className='size-8'
            aria-label='Deactivate selected users'
            title='Deactivate selected users'
          >
            <UserX />
            <span className='sr-only'>Deactivate selected users</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>Deactivate selected users</p>
        </TooltipContent>
      </Tooltip>
    </BulkActionsToolbar>
  )
}
