import type { NavGroup, NavItem, NavCollapsible, NavLink } from '../types'

export const EVERYTHING_FEATURE = '*'

/**
 * Locked copy of an unlicensed item (Q-L7): visible, muted, and linking to
 * the existing /license-denied upgrade page instead of the real route.
 * Only items that opt in with `lockedWhenUnlicensed` get this treatment;
 * every existing entry keeps today's hide-when-unlicensed behaviour, so a
 * grandfathered/demo licence sees exactly the same sidebar as before.
 */
function lockedLink(item: NavItem): NavLink {
  const { items: _items, ...rest } = item as NavCollapsible
  return {
    ...rest,
    url: '/license-denied',
    search: { feature: item.feature ?? '' },
    locked: true,
  } as NavLink
}

export function filterNavItems(
  items: NavItem[],
  features: string[],
  permissions: string[] = [],
): NavItem[] {
  const hasFeature = (key: string) => features.includes(EVERYTHING_FEATURE) || features.includes(key)
  // Only gate on the keys we were actually given: a caller that omits the
  // permission list is not asserting "no permissions", so items with a
  // declared `permissions` requirement stay hidden until a list arrives.
  const hasAnyPermission = (keys?: string[]) =>
    !keys || keys.length === 0 || (Array.isArray(permissions) && keys.some((key) => permissions.includes(key)))
  return items.reduce<NavItem[]>((acc, item) => {
    if ('items' in item && item.items) {
      const parentHasFeature = (!item.feature || hasFeature(item.feature)) && (!item.anyFeature || item.anyFeature.some(hasFeature))
      const parentHasPermission = hasAnyPermission(item.permissions)
      if (!parentHasPermission) return acc
      if (!parentHasFeature) {
        // Locked parent: one locked entry, children are not exposed.
        if (item.lockedWhenUnlicensed) acc.push(lockedLink(item))
        return acc
      }
      const subItems = filterNavItems(item.items, features, permissions)
      if (subItems.length === 0) return acc
      acc.push({ ...item, items: subItems } as NavCollapsible)
    } else {
      if (!hasAnyPermission(item.permissions)) return acc
      if ((item.feature && !hasFeature(item.feature))
        || (item.anyFeature && !item.anyFeature.some(hasFeature))) {
        if (item.lockedWhenUnlicensed) acc.push(lockedLink(item))
        return acc
      }
      acc.push(item as NavLink)
    }
    return acc
  }, [])
}
