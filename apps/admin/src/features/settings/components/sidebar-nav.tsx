import { useState, type JSX } from 'react'
import { useLocation, useNavigate, Link } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Lock } from 'lucide-react'
import { useLicenseStore } from '@/stores/license-store'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type SidebarNavItem = {
  href: string
  title: string
  icon: JSX.Element
  /**
   * Licence key gating this entry. Unlicensed entries are hidden unless
   * `lockedWhenUnlicensed` is set, in which case they stay visible as a
   * locked entry linking to /license-denied (Q-L7). No existing settings
   * entry sets either field yet — grandfather licences (Q-L5) come first,
   * so today's settings nav is unchanged.
   */
  feature?: string
  lockedWhenUnlicensed?: boolean
}

type SidebarNavGroup = {
  groupLabel: string
  items: SidebarNavItem[]
}

type SidebarNavProps = React.HTMLAttributes<HTMLElement> & {
  items?: SidebarNavItem[]
  groups?: SidebarNavGroup[]
}

export function SidebarNav({ className, items: rawItems, groups: rawGroups, ...props }: SidebarNavProps) {
  const { pathname } = useLocation()
  const hasFeature = useLicenseStore((state) => state.hasFeature)
  const loaded = useLicenseStore((state) => state.loaded)

  // Resolve licence gating once: hide unlicensed, or lock when opted in.
  // Before the licence loads, entries render as today (no flash of locks).
  const resolveItem = (item: SidebarNavItem): SidebarNavItem | null => {
    if (!item.feature || !loaded || hasFeature(item.feature)) return item
    if (!item.lockedWhenUnlicensed) return null
    return {
      ...item,
      href: `/license-denied?feature=${encodeURIComponent(item.feature)}`,
      title: item.title,
      icon: (
        <span className='inline-flex items-center gap-1 opacity-60'>
          {item.icon}
          <Lock size={12} aria-hidden='true' />
        </span>
      ),
    }
  }
  const items = rawItems
    ?.map(resolveItem)
    .filter((i): i is SidebarNavItem => i !== null)
  const groups = rawGroups
    ?.map((g) => ({
      ...g,
      items: g.items
        .map(resolveItem)
        .filter((i): i is SidebarNavItem => i !== null),
    }))
    .filter((g) => g.items.length > 0)
  const navigate = useNavigate()
  const [val, setVal] = useState(pathname ?? '')

  const allItems: SidebarNavItem[] = groups
    ? groups.flatMap(g => g.items)
    : items ?? []

  const handleSelect = (e: string) => {
    setVal(e)
    navigate({ to: e })
  }

  return (
    <>
      <div className='p-1 md:hidden'>
        <Select value={val} onValueChange={handleSelect}>
          <SelectTrigger className='h-12 sm:w-48'>
            <SelectValue placeholder='Select setting' />
          </SelectTrigger>
          <SelectContent>
            {groups
              ? groups.flatMap(group =>
                  group.items.map(item => (
                    <SelectItem key={item.href} value={item.href}>
                      <div className='flex gap-x-4 px-2 py-1'>
                        <span className='scale-125'>{item.icon}</span>
                        <span className='text-md'>{item.title}</span>
                      </div>
                    </SelectItem>
                  ))
                )
              : allItems.map(item => (
                  <SelectItem key={item.href} value={item.href}>
                    <div className='flex gap-x-4 px-2 py-1'>
                      <span className='scale-125'>{item.icon}</span>
                      <span className='text-md'>{item.title}</span>
                    </div>
                  </SelectItem>
                ))}
          </SelectContent>
        </Select>
      </div>

      {/* Medium screens (horizontal scroll) */}
      <ScrollArea
        orientation='horizontal'
        type='always'
        className='hidden w-full min-w-40 bg-background px-1 py-2 md:block lg:hidden'
      >
        <nav
          className={cn(
            'flex space-x-2 py-1',
            className
          )}
          {...props}
        >
          {groups
            ? groups.map(group => (
                <div key={group.groupLabel} className='flex space-x-2'>
                  {group.items.map(item => (
                    <Link
                      key={item.href}
                      to={item.href}
                      className={cn(
                        buttonVariants({ variant: 'ghost' }),
                        pathname === item.href
                          ? 'bg-muted hover:bg-accent'
                          : 'hover:bg-accent hover:underline',
                        'justify-start whitespace-nowrap'
                      )}
                    >
                      <span className='me-2 shrink-0'>{item.icon}</span>
                      {item.title}
                    </Link>
                  ))}
                </div>
              ))
            : allItems.map(item => (
                <Link
                  key={item.href}
                  to={item.href}
                  className={cn(
                    buttonVariants({ variant: 'ghost' }),
                    pathname === item.href
                      ? 'bg-muted hover:bg-accent'
                      : 'hover:bg-accent hover:underline',
                    'justify-start whitespace-nowrap'
                  )}
                >
                  <span className='me-2 shrink-0'>{item.icon}</span>
                  {item.title}
                </Link>
              ))}
        </nav>
      </ScrollArea>

      {/* Large screens (vertical scrollable sidebar) */}
      <ScrollArea
        orientation='vertical'
        className='hidden lg:flex lg:flex-col min-h-0 w-full min-w-40 bg-background px-1 py-2 flex-1 pr-3'
      >
        <nav
          className={cn(
            'flex flex-col space-y-1',
            className
          )}
          {...props}
        >
          {groups
            ? groups.map(group => (
                <div key={group.groupLabel} className='space-y-0.5'>
                  <h4 className='px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60'>
                    {group.groupLabel}
                  </h4>
                  {group.items.map(item => (
                    <Link
                      key={item.href}
                      to={item.href}
                      className={cn(
                        buttonVariants({ variant: 'ghost' }),
                        pathname === item.href
                          ? 'bg-muted hover:bg-accent'
                          : 'hover:bg-accent hover:underline',
                        'justify-start w-full h-auto min-h-9 whitespace-normal text-left leading-snug rounded-[4px]'
                      )}
                    >
                      <span className='me-2 shrink-0'>{item.icon}</span>
                      {item.title}
                    </Link>
                  ))}
                </div>
              ))
            : allItems.map(item => (
                <Link
                  key={item.href}
                  to={item.href}
                  className={cn(
                    buttonVariants({ variant: 'ghost' }),
                    pathname === item.href
                      ? 'bg-muted hover:bg-accent'
                      : 'hover:bg-accent hover:underline',
                    'justify-start w-full h-auto min-h-9 whitespace-normal text-left leading-snug rounded-[4px]'
                  )}
                >
                  <span className='me-2 shrink-0'>{item.icon}</span>
                  {item.title}
                </Link>
              ))}
        </nav>
      </ScrollArea>
    </>
  )
}
