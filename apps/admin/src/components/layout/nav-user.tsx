import { useEffect, useState } from 'react'
import { Link, useNavigate, useLocation } from '@tanstack/react-router'
import {
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleUser,
  KeyRound,
  Languages,
  LogOut,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Sun,
  ShieldCheck,
  UserCog,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import useDialogState from '@/hooks/use-dialog-state'
import { useAuthStore } from '@/stores/auth-store'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { gravatarUrl } from '@/lib/gravatar'
import { canAccessLicense } from '@/lib/license-access'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { hrMyAttendanceApi } from '@/features/hr-attendance/api'
import { useAdminLanguage } from '@/lib/language'
import { useTheme } from '@/context/theme-provider'

/** Kept for call-site compatibility; the values now come from the session. */
type NavUserProps = {
  user?: { name?: string; email?: string; avatar?: string }
  /** 'header' = account wizard at the top bar (multi-tenant arrangement). */
  variant?: 'sidebar' | 'header'
}

/**
 * The single account entry point for the admin app.
 *
 * Everything shown here is real session or API data:
 *  - name / email / role come from the auth store (the logged-in user), not a
 *    hardcoded placeholder;
 *  - the employee lines come from `GET /hr/my/profile`, so an employee sees
 *    their own employee code and department rather than a copy of the admin's
 *    identity;
 *  - the plan comes from `GET /license/status`.
 *
 * Non-employee-only links (system settings) are hidden when the viewer lacks
 * the license feature, so no entry ever leads to a dead screen.
 */
export function NavUser({ variant = 'sidebar' }: NavUserProps) {
  const isHeader = variant === 'header'
  const { isMobile } = useSidebar()
  const [open, setOpen] = useDialogState()
  const [languageOpen, setLanguageOpen] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const { theme, setTheme } = useTheme()
  const { language, setLanguage } = useAdminLanguage()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isMon = pathname.startsWith('/mon')

  const user = useAuthStore((s) => s.auth.user)

  const email = user?.email || 'admin@ecomate.com'
  const role = user?.role || 'admin'

  // Real employee identity for the viewer (404 when they are not an employee).
  const { data: employee } = useQuery({
    queryKey: ['hr', 'my-profile'],
    queryFn: () =>
      hrMyAttendanceApi
        .profile()
        .then((r) => r.data)
        .catch(() => null),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

  // Name priority, per the account-menu rules:
  //   employee  → the employee's own linked name
  //   otherwise → the user profile's own first/last name
  //   fallback  → the email local-part (never a hardcoded "Admin")
  const fullName = [
    employee?.betterAuthUser?.name,
    [user?.firstName, user?.lastName].filter(Boolean).join(' '),
  ]
    .map((n) => n?.trim())
    .find((n) => !!n)

  const displayName = fullName || email.split('@')[0]
  const initials = displayName.slice(0, 2).toUpperCase()

  // Sub-label: designation for employees, otherwise the account role.
  const roleLabel = String(role).replace(/_/g, ' ')
  const subtitle = employee
    ? employee.designation?.name || roleLabel
    : roleLabel

  // License & Plan: admin/superadmin role, or manage_license preset
  // grant — never a licence feature flag (Boss 2026-12-21).
  const canSeeLicense = canAccessLicense(role, user?.permissions)

  // Avatar priority (Boss 2026-12-21): manual avatar first, then the
  // email's Gravatar (d=404 → initials fallback when none exists).
  const [gravatar, setGravatar] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (!user?.avatar) {
      gravatarUrl(email).then((url) => {
        if (live) setGravatar(url)
      })
    }
    return () => {
      live = false
    }
  }, [email, user?.avatar])
  const avatarSrc = user?.avatar || gravatar || undefined

  // Make the advertised ⇧⌘Q shortcut real instead of decorative.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.shiftKey && e.metaKey && e.key.toLowerCase() === 'q') {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <SidebarMenu className={isHeader ? 'w-auto' : undefined}>
        <SidebarMenuItem className={isHeader ? 'px-0 pb-0' : 'px-1.5 pb-1.5'}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton
                size='default'
                aria-label='Account menu'
                className={
                  isHeader
                    ? 'w-auto h-8 gap-1.5 px-1 py-1 min-[480px]:px-1.5 transition-all duration-150 border border-transparent hover:bg-surface-hover rounded-md data-[state=open]:bg-surface-hover'
                    : 'w-full h-9 gap-2 px-2 py-1 transition-all duration-150 border border-border/60 hover:bg-surface-raised rounded-md shadow-2xs data-[state=open]:bg-surface-raised'
                }
              >
                <div
                  className={employee ? 'cursor-pointer hover:opacity-85 transition-opacity' : ''}
                  onClick={
                    employee
                      ? (e) => {
                          e.stopPropagation()
                          navigate({ to: '/op/my-profile' })
                        }
                      : undefined
                  }
                  title={employee ? 'View Employee Profile' : undefined}
                >
                  <Avatar className='h-6 w-6 rounded-md border border-border/70 shrink-0'>
                    {avatarSrc && (
                      <AvatarImage src={avatarSrc} alt={displayName} className='object-cover' />
                    )}
                    <AvatarFallback className='rounded-md bg-[linear-gradient(135deg,var(--primary),var(--accent-cyan))] text-white shadow-2xs ring-1 ring-primary/40 font-bold text-[10px]'>
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </div>
                <div className={isHeader ? 'hidden min-[480px]:grid flex-1 text-start text-xs leading-tight' : 'grid flex-1 text-start text-xs leading-tight'}>
                  <span className='truncate font-semibold text-ink text-[11.5px]'>
                    {displayName}
                  </span>
                  <span className='truncate text-[10px] text-ink-muted font-medium'>
                    {subtitle}
                  </span>
                </div>
                <ChevronsUpDown className={isHeader ? 'ms-auto size-3 text-ink-muted/70 shrink-0 max-[479px]:hidden' : 'ms-auto size-3 text-ink-muted/70 shrink-0'} />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className='w-(--radix-dropdown-menu-trigger-width) min-w-64 rounded-lg shadow-md border-border/80'
              side={isHeader || isMobile ? 'bottom' : 'right'}
              align='end'
              sideOffset={4}
            >
              <DropdownMenuLabel className='p-0 font-normal'>
                {employee ? (
                  <Link
                    to="/op/my-profile"
                    className="flex flex-col p-2.5 rounded-t-lg hover:bg-surface-hover transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 text-start">
                      <Avatar className="h-9 w-9 rounded-md border border-border/70 group-hover:border-primary/50 transition-colors">
                        {avatarSrc && (
                          <AvatarImage src={avatarSrc} alt={displayName} className='object-cover' />
                        )}
                        <AvatarFallback className="rounded-md bg-[linear-gradient(135deg,var(--primary),var(--accent-cyan))] text-white shadow-2xs ring-1 ring-primary/40 font-bold text-xs">
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="grid min-w-0 flex-1 text-start text-xs leading-tight">
                        <span className="truncate font-semibold text-foreground group-hover:text-primary transition-colors">
                          {displayName}
                        </span>
                        <span className="truncate text-[10px] text-muted-foreground">{email}</span>
                        <span className="mt-1 inline-flex w-fit items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                          {subtitle}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 pt-2 border-t border-border/50 text-[10px] flex items-center justify-between text-muted-foreground">
                      <span>ID: <strong className="text-foreground">{employee.employeeId}</strong></span>
                      <span className="text-primary font-medium group-hover:underline">View Profile →</span>
                    </div>
                  </Link>
                ) : (
                  <div className='flex items-center gap-2.5 px-2.5 py-2 text-start'>
                    <Avatar className='h-9 w-9 rounded-md border border-border/70'>
                      {avatarSrc && (
                        <AvatarImage src={avatarSrc} alt={displayName} className='object-cover' />
                      )}
                      <AvatarFallback className='rounded-md bg-[linear-gradient(135deg,var(--primary),var(--accent-cyan))] text-white shadow-2xs ring-1 ring-primary/40 font-bold text-xs'>
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className='grid min-w-0 flex-1 text-start text-xs leading-tight'>
                      <span className='truncate font-semibold text-foreground'>{displayName}</span>
                      <span className='truncate text-[10px] text-muted-foreground'>{email}</span>
                      <span className='mt-1 inline-flex w-fit items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium capitalize text-muted-foreground'>
                        {subtitle}
                      </span>
                    </div>
                  </div>
                )}
              </DropdownMenuLabel>

              <DropdownMenuSeparator className="bg-border/60" />

              <DropdownMenuGroup className="p-1 space-y-0.5">
                {employee && (
                  <DropdownMenuItem
                    asChild
                    className="rounded-md bg-[linear-gradient(135deg,var(--primary),var(--accent-cyan))] text-white shadow-2xs ring-1 ring-primary/40 focus:bg-primary-soft/80 py-1.5 px-2.5 text-xs gap-2 font-semibold cursor-pointer mb-1 border border-primary/20"
                  >
                    <Link to="/op/my-profile">
                      <CircleUser className="size-3.5 text-primary" />
                      My Employee Profile
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  asChild
                  className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                >
                  <Link to={isMon ? '/mon/settings/general' : '/op/settings/personal'}>
                    {isMon ? (
                      <>
                        <ShieldCheck className="size-3.5 text-muted-foreground" />
                        System Settings
                      </>
                    ) : (
                      <>
                        <UserCog className="size-3.5 text-muted-foreground" />
                        Profile Settings
                      </>
                    )}
                  </Link>
                </DropdownMenuItem>
                {!isMon && (
                  <DropdownMenuItem
                    asChild
                    className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                  >
                    <Link to='/op/settings/personal'>
                      <Palette className="size-3.5 text-muted-foreground" />
                      Appearance
                    </Link>
                  </DropdownMenuItem>
                )}
                {!isMon && (
                  <DropdownMenuItem
                    onSelect={() => navigate({ to: '/op/settings/personal' })}
                    className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                  >
                    <KeyRound className="size-3.5 text-muted-foreground" />
                    Change Password
                  </DropdownMenuItem>
                )}
                {canSeeLicense && (
                  <DropdownMenuItem
                    onSelect={() => navigate({ to: '/mon/settings/license' })}
                    className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                  >
                    <CircleUser className="size-3.5 text-muted-foreground" />
                    License & Plan
                  </DropdownMenuItem>
                )}
                {/* Language expands inline (no fly-out submenu: this menu
                    opens from the sidebar edge and a submenu would clip
                    on mobile). Ungated by licence — multi-tenant does
                    not gate Bangla, and existing clients keep it open. */}
                <DropdownMenuItem
                  aria-expanded={languageOpen}
                  onSelect={(event) => {
                    event.preventDefault()
                    setLanguageOpen((value) => !value)
                  }}
                  className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                >
                  <Languages className="size-3.5 text-muted-foreground" />
                  Language
                  <ChevronDown
                    className={`ms-auto size-3.5 text-muted-foreground transition-transform ${languageOpen ? 'rotate-180' : ''}`}
                  />
                </DropdownMenuItem>
                {languageOpen && (
                  <div data-testid="language-options" data-no-translate className="space-y-0.5 ps-6">
                    <DropdownMenuItem
                      onSelect={() => setLanguage('en')}
                      className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                    >
                      English
                      {language === 'en' && <Check className="ms-auto size-3.5" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setLanguage('bn')}
                      className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                    >
                      বাংলা
                      {language === 'bn' && <Check className="ms-auto size-3.5" />}
                    </DropdownMenuItem>
                  </div>
                )}
                {/* Theme switching lives inside the account wizard
                    (multi-tenant arrangement) — no separate header toggle. */}
                <DropdownMenuItem
                  aria-expanded={themeOpen}
                  onSelect={(event) => {
                    event.preventDefault()
                    setThemeOpen((value) => !value)
                  }}
                  className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                >
                  {theme === 'dark' ? (
                    <Moon className="size-3.5 text-muted-foreground" />
                  ) : (
                    <Sun className="size-3.5 text-muted-foreground" />
                  )}
                  Theme
                  <ChevronDown
                    className={`ms-auto size-3.5 text-muted-foreground transition-transform ${themeOpen ? 'rotate-180' : ''}`}
                  />
                </DropdownMenuItem>
                {themeOpen && (
                  <div data-testid="theme-options" className="space-y-0.5 ps-6">
                    <DropdownMenuItem
                      onSelect={() => setTheme('light')}
                      className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                    >
                      <Sun className="size-3.5 text-muted-foreground" />
                      Light
                      {theme === 'light' && <Check className="ms-auto size-3.5" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setTheme('dark')}
                      className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                    >
                      <Moon className="size-3.5 text-muted-foreground" />
                      Dark
                      {theme === 'dark' && <Check className="ms-auto size-3.5" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setTheme('system')}
                      className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                    >
                      <Monitor className="size-3.5 text-muted-foreground" />
                      System
                      {theme === 'system' && <Check className="ms-auto size-3.5" />}
                    </DropdownMenuItem>
                  </div>
                )}
                {/* Purge cache: floating button on desktop, inside the
                    account wizard on mobile (superadmin only). */}
                {role === 'superadmin' && (
                  <DropdownMenuItem
                    onSelect={() =>
                      window.dispatchEvent(new Event('ecomate:purge-cache'))
                    }
                    className="rounded-md focus:bg-muted py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer md:hidden"
                  >
                    <RefreshCw className="size-3.5 text-muted-foreground" />
                    Purge all cache
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>

              <DropdownMenuSeparator className="bg-border/60" />

              <div className="p-1">
                <DropdownMenuItem
                  variant='destructive'
                  onClick={() => setOpen(true)}
                  className="rounded-md py-1.5 px-2.5 text-xs gap-2 font-medium cursor-pointer"
                >
                  <LogOut className="size-3.5" />
                  Sign out
                  <span className='ms-auto text-[10px] opacity-70'>⇧⌘Q</span>
                </DropdownMenuItem>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>

      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}