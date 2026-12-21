import React from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowRight,
  ChevronRight,
  Laptop,
  Moon,
  Sun,
  SearchX,
  AlertCircle,
  RotateCcw,
  Clock,
} from 'lucide-react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { sidebarData } from './layout/data/sidebar-data'
import { filterNavItems } from './layout/data/sidebar-filter'
import { useLicenseStore } from '@/stores/license-store'
import { useAuthStore } from '@/stores/auth-store'
import { buildPalettePages, filterPalettePages } from './palette-pages'
import { ScrollArea } from './ui/scroll-area'

const EMPTY_PERMISSIONS: string[] = []

function formatCurrency(n: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'BDT',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n)
}

export function CommandPalette() {
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const features = useLicenseStore((s) => s.features)
  const permissions = useAuthStore((s) => s.auth.user?.permissions) ?? EMPTY_PERMISSIONS
  const {
    open,
    setOpen,
    mode,
    query,
    results,
    isLoading,
    error,
    recentSearches,
    search,
    clearRecentSearches,
    addRecentSearch,
  } = useSearch()

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen],
  )

  // Same licence + permission gating as the sidebar: without the user's
  // permissions, permission-gated pages (Sales Channels, Activity Logs)
  // could never appear in the palette at all.
  const filteredNavGroups = React.useMemo(
    () => sidebarData.navGroups
      .map((g) => ({ ...g, items: filterNavItems(g.items, features, permissions) }))
      .filter((g) => g.items.length > 0),
    [features, permissions],
  )

  const trimmedQuery = query.trim()

  // Page results while typing (space-insensitive), in both modes. Before
  // this, nav pages only rendered with an empty query, so typing a page
  // name hid every page and only API entity results could match.
  const pageResults = React.useMemo(
    () => filterPalettePages(buildPalettePages(filteredNavGroups), trimmedQuery),
    [filteredNavGroups, trimmedQuery],
  )

  const goToPage = React.useCallback(
    (url: string | undefined, search?: Record<string, string>) => {
      if (!url) return
      runCommand(() => {
        if (/^https?:\/\//i.test(url)) {
          window.open(url, '_blank', 'noopener,noreferrer')
        } else if (search) {
          navigate({ to: url, search: search as never })
        } else {
          navigate({ to: url })
        }
      })
    },
    [navigate, runCommand],
  )

  const handleSelect = (
    type: 'order' | 'product' | 'customer',
    id: string,
    label: string,
  ) => {
    addRecentSearch(label)
    runCommand(() => {
      const paths: Record<string, string> = {
        order: `/op/orders/${id}`,
        product: `/op/products/${id}`,
        customer: `/op/customers/${id}`,
      }
      navigate({ to: paths[type] })
    })
  }

  const hasApiResults =
    results.orders.length > 0 ||
    results.products.length > 0 ||
    results.customers.length > 0

  const showApiSection = trimmedQuery.length >= 2 && !isLoading && !error

  return (
    <CommandDialog
      modal
      shouldFilter={false}
      open={open}
      onOpenChange={setOpen}
      // Mobile: top-anchored full-width sheet (keyboard rises below it,
      // results stay visible); desktop keeps the centered palette.
      className='max-md:top-3 max-md:max-w-[calc(100%-1.5rem)] max-md:translate-y-0'
    >
      <CommandInput
        autoFocus
        placeholder={mode === 'search' ? 'Search orders, products, customers...' : 'Type a command or search...'}
        value={query}
        onValueChange={search}
      />
      <CommandList>
        <ScrollArea type='hover' className='h-72 pe-1'>
          {/* Loading state */}
          {isLoading && (
            <div className='flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground'>
              <EcoMateLoader size="sm" />
              Searching...
            </div>
          )}

          {/* Error state */}
          {error && (
            <div className='flex items-center justify-center gap-2 py-8 text-sm text-red-500'>
              <AlertCircle className='h-4 w-4' />
              {error}
              <button
                className='underline hover:no-underline ms-2'
                onClick={() => search(query)}
              >
                <RotateCcw className='h-3 w-3 inline me-1' />
                Retry
              </button>
            </div>
          )}

          {/* No results */}
          {!isLoading && !error && trimmedQuery.length >= 2 && !hasApiResults && pageResults.length === 0 && (
            <div className='flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground'>
              <SearchX className='h-8 w-8' />
              <span>
                No results found for &ldquo;{query}&rdquo;
              </span>
            </div>
          )}

          {/* API Results */}
          {showApiSection && hasApiResults && (
            <>
              {results.orders.length > 0 && (
                <CommandGroup heading='Orders'>
                  {results.orders.map((order) => (
                    <CommandItem
                      key={`order-${order.id}`}
                      value={`order-${order.displayId}`}
                      onSelect={() =>
                        handleSelect(
                          'order',
                          order.id,
                          `#${order.displayId}`,
                        )
                      }
                    >
                      <div className='flex w-full items-center justify-between gap-2'>
                        <div className='flex items-center gap-2 min-w-0'>
                          <ArrowRight className='size-3 shrink-0 text-muted-foreground/80' />
                          <span className='font-medium'>
                            #{order.displayId}
                          </span>
                          {order.customerName && (
                            <span className='text-muted-foreground truncate'>
                              {order.customerName}
                            </span>
                          )}
                        </div>
                        <div className='flex items-center gap-2 shrink-0'>
                          {order.total != null && (
                            <span className='text-xs tabular-nums'>
                              {formatCurrency(order.total)}
                            </span>
                          )}
                          {order.status && (
                            <span className='text-[10px] px-1.5 py-0.5 rounded-full bg-muted'>
                              {order.status}
                            </span>
                          )}
                        </div>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {results.products.length > 0 && (
                <CommandGroup heading='Products'>
                  {results.products.map((product) => (
                    <CommandItem
                      key={`product-${product.id}`}
                      value={`product-${product.name}`}
                      onSelect={() =>
                        handleSelect(
                          'product',
                          product.id,
                          product.name || '',
                        )
                      }
                    >
                      <div className='flex w-full items-center justify-between gap-2'>
                        <div className='flex items-center gap-2 min-w-0'>
                          <ArrowRight className='size-3 shrink-0 text-muted-foreground/80' />
                          <span className='truncate'>{product.name}</span>
                        </div>
                        <div className='flex items-center gap-2 shrink-0'>
                          {product.sku && (
                            <span className='text-[10px] text-muted-foreground'>
                              {product.sku}
                            </span>
                          )}
                          {product.price != null && (
                            <span className='text-xs tabular-nums'>
                              {formatCurrency(product.price)}
                            </span>
                          )}
                        </div>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {results.customers.length > 0 && (
                <CommandGroup heading='Customers'>
                  {results.customers.map((customer) => (
                    <CommandItem
                      key={`customer-${customer.id}`}
                      value={`customer-${customer.name}`}
                      onSelect={() =>
                        handleSelect(
                          'customer',
                          customer.id,
                          customer.name || '',
                        )
                      }
                    >
                      <div className='flex w-full items-center gap-2'>
                        <ArrowRight className='size-3 shrink-0 text-muted-foreground/80' />
                        <span>{customer.name}</span>
                        <span className='text-xs text-muted-foreground'>
                          {customer.phone}
                        </span>
                        {customer.email && (
                          <span className='text-xs text-muted-foreground hidden sm:inline'>
                            {customer.email}
                          </span>
                        )}
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              <CommandSeparator />
            </>
          )}

          {/* Page results (space-insensitive nav index) */}
          {trimmedQuery.length > 0 && pageResults.length > 0 && (
            <CommandGroup heading='Pages'>
              {pageResults.map((page) => (
                <CommandItem
                  key={`page-${page.parentTitle ?? ''}-${page.title}-${page.url}`}
                  value={`page-${page.parentTitle ?? ''} ${page.title} ${page.url}`}
                  onSelect={() => goToPage(page.url, page.search)}
                >
                  <div className='flex size-4 items-center justify-center'>
                    <ArrowRight className='size-2 text-muted-foreground/80' />
                  </div>
                  <span className={page.locked ? 'opacity-60' : undefined}>
                    {page.parentTitle ? (
                      <>
                        {page.parentTitle}{' '}
                        <ChevronRight className='size-3 inline' /> {page.title}
                      </>
                    ) : (
                      page.title
                    )}
                  </span>
                  <span className='ms-auto text-[10px] text-muted-foreground'>
                    {page.locked ? 'Locked' : page.url}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* Recent Searches (only when input is empty) */}
          {trimmedQuery.length === 0 && recentSearches.length > 0 && (
            <CommandGroup heading='Recent Searches'>
              {recentSearches.map((s, i) => (
                <CommandItem
                  key={`recent-${i}`}
                  value={`recent-${s}`}
                  onSelect={() => search(s)}
                >
                  <Clock className='size-3 text-muted-foreground/80' />
                  <span>{s}</span>
                </CommandItem>
              ))}
              <CommandItem onSelect={clearRecentSearches}>
                <span className='text-xs text-muted-foreground'>
                  Clear recent searches
                </span>
              </CommandItem>
            </CommandGroup>
          )}

          {/* Navigation + Theme (only in command mode with no query) */}
          {mode === 'command' && trimmedQuery.length === 0 && !isLoading && !error && (
            <>
              {filteredNavGroups.map((group) => (
                <CommandGroup
                  key={group.title || 'nav'}
                  heading={group.title}
                >
                  {group.items.map((navItem, i) => {
                    if (navItem.url) {
                      return (
                        <CommandItem
                          key={`nav-${navItem.url}-${i}`}
                          value={navItem.title}
                          onSelect={() => goToPage(navItem.url, navItem.search)}
                        >
                          <div className='flex size-4 items-center justify-center'>
                            <ArrowRight className='size-2 text-muted-foreground/80' />
                          </div>
                          {navItem.title}
                        </CommandItem>
                      )
                    }
                    return navItem.items?.map((subItem, si) => (
                      <CommandItem
                        key={`nav-${navItem.title}-${subItem.url}-${si}`}
                        value={`${navItem.title}-${subItem.url}`}
                        onSelect={() => goToPage(subItem.url, subItem.search)}
                      >
                        <div className='flex size-4 items-center justify-center'>
                          <ArrowRight className='size-2 text-muted-foreground/80' />
                        </div>
                        {navItem.title}{' '}
                        <ChevronRight className='size-3' /> {subItem.title}
                      </CommandItem>
                    ))
                  })}
                </CommandGroup>
              ))}
              <CommandSeparator />
              <CommandGroup heading='Theme'>
                <CommandItem
                  onSelect={() => runCommand(() => setTheme('light'))}
                >
                  <Sun className='size-3' /> <span>Light</span>
                </CommandItem>
                <CommandItem
                  onSelect={() => runCommand(() => setTheme('dark'))}
                >
                  <Moon className='size-3' /> <span>Dark</span>
                </CommandItem>
                <CommandItem
                  onSelect={() => runCommand(() => setTheme('system'))}
                >
                  <Laptop className='size-3' /> <span>System</span>
                </CommandItem>
              </CommandGroup>
            </>
          )}
        </ScrollArea>
      </CommandList>
    </CommandDialog>
  )
}
