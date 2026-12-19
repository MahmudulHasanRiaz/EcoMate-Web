import { describe, expect, it } from 'vitest'
import { sidebarData } from './layout/data/sidebar-data'
import { filterNavItems } from './layout/data/sidebar-filter'
import {
  buildPalettePages,
  filterPalettePages,
  normalizePaletteText,
  type PalettePage,
} from './palette-pages'

/** Palette page index exactly as CommandPalette builds it. */
function palettePages(features: string[], permissions: string[]): PalettePage[] {
  const groups = sidebarData.navGroups
    .map((g) => ({ ...g, items: filterNavItems(g.items, features, permissions) }))
    .filter((g) => g.items.length > 0)
  return buildPalettePages(groups)
}

const ALL_FEATURES = ['*']
const PAGE_PERMISSIONS = ['view_stores', 'view_users']

describe('normalizePaletteText', () => {
  it('makes spacing, hyphenation and case irrelevant', () => {
    expect(normalizePaletteText('Sales Channels')).toBe('saleschannels')
    expect(normalizePaletteText('SalesChannels')).toBe('saleschannels')
    expect(normalizePaletteText('sales-channels')).toBe('saleschannels')
    expect(normalizePaletteText('  sales   channels  ')).toBe('saleschannels')
    expect(normalizePaletteText('Activity Logs')).toBe('activitylogs')
  })
})

describe('palette page index (new pages)', () => {
  const pages = palettePages(ALL_FEATURES, PAGE_PERMISSIONS)

  it('indexes inbox, sales-channels, activity-logs and help pages', () => {
    const urls = pages.map((p) => p.url)
    expect(urls).toContain('/op/inbox')
    expect(urls).toContain('/op/sales-channels')
    expect(urls).toContain('/op/sales-channels/sync-center')
    expect(urls).toContain('/mon/activity-logs')
    expect(urls).toContain('/op/help-center')
    expect(urls).toContain('/mon/help-center')
  })

  it.each([
    'Sales Channels',
    'SalesChannels',
    'sales-channels',
    'sales  channels',
    'channels sales',
  ])('finds Sales Channels for query %j', (query) => {
    const results = filterPalettePages(pages, query)
    expect(results.some((p) => p.url === '/op/sales-channels')).toBe(true)
    expect(results[0].title).toBe('Sales Channels')
  })

  it.each([
    ['inbox', '/op/inbox'],
    ['Unified Inbox', '/op/inbox'],
    ['activity logs', '/mon/activity-logs'],
    ['ActivityLogs', '/mon/activity-logs'],
    ['activity-logs', '/mon/activity-logs'],
    ['help', '/op/help-center'],
    ['Help Center', '/op/help-center'],
  ])('finds %j -> %s', (query, url) => {
    expect(filterPalettePages(pages, query).some((p) => p.url === url)).toBe(true)
  })

  it('returns nothing for an empty or separator-only query', () => {
    expect(filterPalettePages(pages, '')).toEqual([])
    expect(filterPalettePages(pages, '   ')).toEqual([])
  })
})

describe('palette page gating follows the sidebar rules', () => {
  it('hides permission-gated pages without the permission', () => {
    const pages = palettePages(ALL_FEATURES, [])
    const urls = pages.map((p) => p.url)
    // Sales Channels hub (internal storefront/POS/showrooms) is core and
    // stays visible; only Sync Center needs view/manage/sync_stores.
    // Activity Logs needs view_users.
    expect(urls).toContain('/op/sales-channels')
    expect(urls).not.toContain('/op/sales-channels/sync-center')
    expect(urls).not.toContain('/mon/activity-logs')
    expect(
      filterPalettePages(pages, 'Sales Channels').some(
        (p) => p.url === '/op/sales-channels',
      ),
    ).toBe(true)
    expect(filterPalettePages(pages, 'activity logs')).toEqual([])
  })

  it('shows unlicensed lockedWhenUnlicensed pages as locked upgrade entries', () => {
    const pages = palettePages([], PAGE_PERMISSIONS)
    const inbox = filterPalettePages(pages, 'inbox')
    expect(inbox).toHaveLength(1)
    expect(inbox[0].url).toBe('/license-denied')
    expect(inbox[0].locked).toBe(true)
    expect(inbox[0].search).toEqual({ feature: 'admin_unified_inbox' })

    // External exclusion locks Sync Center only: the internal hub and
    // showrooms stay reachable, Sync Center is the locked upgrade entry.
    const channels = filterPalettePages(pages, 'Sales Channels')
    expect(channels.some((p) => p.url === '/op/sales-channels' && !p.locked)).toBe(true)
    const locked = channels.filter((p) => p.locked)
    expect(locked).toHaveLength(1)
    expect(locked[0].title).toBe('Sync Center')
    expect(locked[0].url).toBe('/license-denied')
    expect(locked[0].search).toEqual({ feature: 'admin_stores' })
  })

  it('hides unlicensed pages that do not opt into locked entries', () => {
    const pages = palettePages([], PAGE_PERMISSIONS)
    // Help Center has no lockedWhenUnlicensed opt-in.
    expect(filterPalettePages(pages, 'help center')).toEqual([])
  })
})
