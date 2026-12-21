import { SearchIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSearch } from '@/context/search-provider'
import { Button } from './ui/button'
import { useLicenseStore } from '@/stores/license-store'

export function GlobalSearchBar({
  className,
  ...props
}: React.ComponentProps<'button'>) {
  const { openSearch, open } = useSearch()
  const loaded = useLicenseStore((s) => s.loaded)
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  if (loaded && !hasFeature('admin_global_search')) return null

  // Boss option A (2026-12-21): on mobile the header search is an
  // icon-only h-9 button so the clock pill gets full one-line room;
  // tapping it opens the same command-palette overlay (autofocused,
  // Esc/backdrop/select closes). Desktop keeps the full search input.
  // CSS-only switch — no JS, no first-paint swap.
  return (
    <Button
      {...props}
      variant='outline'
      aria-label='Search orders, products, customers'
      aria-expanded={open}
      aria-keyshortcuts='Meta+K Control+K'
      className={cn(
        'group relative h-9 w-9 shrink-0 justify-center rounded-[4px] bg-muted/25 p-0 text-sm font-normal text-muted-foreground shadow-none hover:bg-surface-hover md:w-48 md:justify-start md:pe-12 lg:w-64 xl:w-80',
        className,
      )}
      onClick={openSearch}
    >
      <SearchIcon
        aria-hidden='true'
        className='md:absolute md:inset-s-1.5 md:top-1/2 md:-translate-y-1/2'
        size={16}
      />
      <span className='ms-6 hidden truncate md:inline'>
        Search orders, products, customers...
      </span>
      <kbd className='pointer-events-none absolute inset-e-[0.3rem] top-[0.3rem] hidden h-5 items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium opacity-100 select-none md:flex'>
        <span className='text-xs'>⌘</span>K
      </kbd>
    </Button>
  )
}
