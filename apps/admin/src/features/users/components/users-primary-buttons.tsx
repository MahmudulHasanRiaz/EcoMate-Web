import { UserPlus } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/stores/auth-store'
import { canCreateUsers } from '../user-status'

export function UsersPrimaryButtons() {
  const navigate = useNavigate()
  const actor = useAuthStore((s) => s.auth.user)

  // Creating accounts needs create_users (superadmin always allowed, same
  // gate as the /mon/users/create route). Account creation happens on the
  // dedicated page; there is no invite flow.
  if (!canCreateUsers(actor)) return null

  return (
    <div className='flex gap-2'>
      <Button className='space-x-1' onClick={() => navigate({ to: '/mon/users/create' })}>
        <span>Create User</span> <UserPlus size={18} />
      </Button>
    </div>
  )
}
