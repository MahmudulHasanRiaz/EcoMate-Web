import type { NavGroup } from './layout/types'

/**
 * Page index for the command palette, flattened from the (already
 * licence/permission-filtered) sidebar nav groups.
 *
 * Matching is space-insensitive: "Sales Channels", "SalesChannels",
 * "sales-channels" and "sales  channels" all normalise to the same string,
 * so how the user spaces or hyphenates a multi-word page name never decides
 * whether the page is found.
 */
export interface PalettePage {
  title: string
  /** Parent nav title for collapsible children (e.g. "Sales Channels"). */
  parentTitle?: string
  url: string
  /** Search params for locked (license-denied) entries. */
  search?: Record<string, string>
  locked?: boolean
}

/** Lowercase and drop every separator, keeping only letters and digits. */
export function normalizePaletteText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function pageHaystack(page: PalettePage): string {
  // The url contributes its segments ("sales-channels" -> "saleschannels",
  // "activity-logs" -> "activitylogs") so route-style queries match too.
  return normalizePaletteText(
    [page.parentTitle ?? '', page.title, page.url].join(' '),
  )
}

/**
 * Space-insensitive match: the whole normalised query must appear in the
 * page's normalised title/parent/url, or every query token must appear
 * (so word order does not matter either, e.g. "channels sales").
 */
export function palettePageMatches(page: PalettePage, query: string): boolean {
  const normalizedQuery = normalizePaletteText(query)
  if (!normalizedQuery) return false
  const haystack = pageHaystack(page)
  if (haystack.includes(normalizedQuery)) return true
  const tokens = query
    .split(/[\s\-_/]+/)
    .map(normalizePaletteText)
    .filter(Boolean)
  return tokens.length > 1 && tokens.every((token) => haystack.includes(token))
}

/**
 * Flatten filtered nav groups into searchable pages. A collapsible parent
 * (e.g. "Sales Channels") becomes a page pointing at its first child, and
 * each child is also listed under the parent's name. Locked entries keep
 * their /license-denied url + feature search param from filterNavItems.
 */
export function buildPalettePages(groups: NavGroup[]): PalettePage[] {
  const pages: PalettePage[] = []
  for (const group of groups) {
    for (const item of group.items) {
      if ('items' in item && item.items && item.items.length > 0) {
        const [firstChild] = item.items
        pages.push({
          title: item.title,
          url: firstChild.url as string,
          search: firstChild.search,
        })
        for (const subItem of item.items) {
          pages.push({
            title: subItem.title,
            parentTitle: item.title,
            url: subItem.url as string,
            search: subItem.search,
            locked: subItem.locked,
          })
        }
      } else if ('url' in item && item.url) {
        pages.push({
          title: item.title,
          url: item.url as string,
          search: item.search,
          locked: item.locked,
        })
      }
    }
  }
  return pages
}

/** Pages matching the query, best (title-prefix) matches first. */
export function filterPalettePages(
  pages: PalettePage[],
  query: string,
  limit = 10,
): PalettePage[] {
  const normalizedQuery = normalizePaletteText(query)
  if (!normalizedQuery) return []
  const rank = (page: PalettePage): number => {
    const title = normalizePaletteText(page.title)
    const parent = normalizePaletteText(page.parentTitle ?? '')
    if (title.startsWith(normalizedQuery)) return 0
    if (parent.startsWith(normalizedQuery)) return 1
    if (title.includes(normalizedQuery)) return 2
    return 3
  }
  return pages
    .filter((page) => palettePageMatches(page, query))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, limit)
}
