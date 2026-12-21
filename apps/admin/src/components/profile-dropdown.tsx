import { Link, useLocation } from '@tanstack/react-router'
import useDialogState from '@/hooks/use-dialog-state'
import { useAuthStore } from '@/stores/auth-store'
import { PersonAvatar } from '@/components/person-avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { useHeaderChrome } from '@/context/header-chrome-provider'

/**
 * Legacy header account menu.
 *
 * The account entry point now lives only in the sidebar footer (NavUser), which
 * shows the same real session data and the same actions. Having both left the
 * top bar crowded and gave two competing account menus, so this renders nothing
 * inside a <Header>. It is still exported because ~90 screens import it directly.
 */
export function ProfileDropdown() {
  const [open, setOpen] = useDialogState()
  const user = useAuthStore((s) => s.auth.user)
  const { pathname } = useLocation()
  const isMon = pathname.startsWith('/mon')
  const headerRendersAccount = useHeaderChrome()

  if (headerRendersAccount) return null

  const displayName = user?.email?.split('@')[0] || 'Admin'

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant='ghost' className='relative h-8 w-8 rounded-full'>
            <PersonAvatar name={displayName} email={user?.email} image={user?.avatar} className='h-8 w-8' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className='w-56' align='end' forceMount>
          <DropdownMenuLabel className='font-normal'>
            <div className='flex flex-col gap-1.5'>
              <p className='text-sm leading-none font-medium'>{displayName}</p>
              <p className='text-xs leading-none text-muted-foreground'>
                {user?.email || 'admin@ecomate.com'}
              </p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
                <DropdownMenuItem asChild>
                  <Link to={isMon ? '/mon/settings/general' : '/op/settings/personal'}>
                    {isMon ? 'System Settings' : 'Profile'}
                  </Link>
                </DropdownMenuItem>
                {!isMon && (
                  <DropdownMenuItem asChild>
                    <Link to='/op/settings/personal'>Billing</Link>
                  </DropdownMenuItem>
                )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant='destructive' onClick={() => setOpen(true)}>
            Sign out
            <DropdownMenuShortcut className='text-current'>
              ⇧⌘Q
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}
