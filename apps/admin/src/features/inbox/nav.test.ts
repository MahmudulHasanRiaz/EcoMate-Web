import { describe, expect, it } from 'vitest'

import { sidebarData } from '@/components/layout/data/sidebar-data'
import { filterNavItems } from '@/components/layout/data/sidebar-filter'
import type { NavItem } from '@/components/layout/types'

function operationalItems(features: string[]): NavItem[] {
  const group = sidebarData.navGroups.find((g) => g.panel === 'operational')
  return filterNavItems(group?.items ?? [], features, ['view_orders'])
}

function findInbox(items: NavItem[]) {
  return items.find((i) => i.title === 'Unified Inbox') as
    | (NavItem & { url?: string; locked?: boolean })
    | undefined
}

describe('Unified Inbox sidebar gating', () => {
  it('shows a locked upgrade entry when admin_unified_inbox is unlicensed', () => {
    const item = findInbox(operationalItems([]))
    expect(item).toBeDefined()
    expect(item?.locked).toBe(true)
    expect(item?.url).toBe('/license-denied')
  })

  it('links to the inbox when licensed', () => {
    const item = findInbox(operationalItems(['admin_unified_inbox']))
    expect(item?.locked).toBeFalsy()
    expect(item?.url).toBe('/op/inbox')
  })

  it('links to the inbox under a wildcard licence', () => {
    const item = findInbox(operationalItems(['*']))
    expect(item?.url).toBe('/op/inbox')
  })
})
