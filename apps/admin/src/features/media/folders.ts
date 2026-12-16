/**
 * Media Library folders — client mirror of backend rules
 * (`apps/backend/src/media/media-folders.ts`). Pure functions,
 * unit-testable without a browser. Server re-validates every path.
 * `Media.folder` is logical ('' = root); built-in roots:
 * products, branding, inbox. Custom folders nest ≤5.
 */

export const MEDIA_CATEGORIES = [
  { id: 'products', label: 'Product images' },
  { id: 'branding', label: 'Branding' },
  { id: 'inbox', label: 'Inbox attachments' },
  { id: 'general', label: 'General' },
] as const

export type MediaCategoryId = (typeof MEDIA_CATEGORIES)[number]['id']

export const BUILTIN_CATEGORY_IDS = new Set<string>([
  'products',
  'branding',
  'inbox',
])

const RESERVED_FOLDER_SEGMENTS = new Set([
  't',
  'tenants',
  'uploads',
  'api',
  'derivatives',
  'backups',
  'courier-settlement',
  'private-local',
  'private-r2',
])

export const MAX_FOLDER_DEPTH = 5

export type MediaFolderNode = {
  path: string
  name: string
  parent: string
  depth: number
  builtin: boolean
  fileCount: number
  totalCount: number
}

/** Normalise a folder path, or null when invalid. */
export function normalizeFolderPath(value: unknown): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  const raw = value.trim().replace(/\\/g, '/')
  if (raw === '' || raw === '/') return ''
  const segments = raw.split('/').filter((s) => s !== '')
  if (segments.length === 0) return ''
  if (segments.length > MAX_FOLDER_DEPTH) return null
  for (const segment of segments) {
    if (
      segment.length < 1 ||
      segment.length > 64 ||
      segment === '.' ||
      segment === '..' ||
      segment !== segment.trim() ||
      !/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(segment) ||
      /[.-]$/.test(segment)
    ) {
      return null
    }
  }
  if (RESERVED_FOLDER_SEGMENTS.has(segments[0].toLowerCase())) return null
  return segments.join('/')
}

export function folderError(value: unknown): string | null {
  // '' is a valid path (the library root), but never a valid folder
  // *name* — check emptiness before validity or this is unreachable.
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    /^[/\\]+$/.test(value.trim())
  ) {
    return 'Enter a folder name'
  }
  if (normalizeFolderPath(value) !== null) return null
  return 'Use letters, numbers, spaces, "-" and "_", up to 5 levels deep'
}

export function categoryOfFolder(
  folder: string | null | undefined,
): MediaCategoryId {
  const first = (folder ?? '').split('/')[0]
  if (BUILTIN_CATEGORY_IDS.has(first)) return first as MediaCategoryId
  return 'general'
}

/** Display path for a stored URL (stable /api/files or legacy). */
export function storageDisplayPath(url: string | null | undefined): string {
  if (!url) return ''
  try {
    const parsed = new URL(url, 'http://localhost')
    if (parsed.pathname === '/api/files') {
      return parsed.searchParams.get('key') ?? url
    }
    if (parsed.pathname.startsWith('/uploads/')) {
      return decodeURIComponent(parsed.pathname.slice('/uploads/'.length))
    }
  } catch {
    return url
  }
  return url
}

export function folderCrumbs(
  folder: string,
): { label: string; path: string }[] {
  if (!folder) return []
  const parts = folder.split('/')
  return parts.map((_, i) => ({
    label: parts[i],
    path: parts.slice(0, i + 1).join('/'),
  }))
}

/** Direct children of `parent`, built-in roots first then by name. */
export function folderChildren(
  folders: MediaFolderNode[],
  parent: string,
): MediaFolderNode[] {
  return folders
    .filter((f) => f.parent === parent)
    .sort(
      (a, b) =>
        (a.builtin ? 0 : 1) - (b.builtin ? 0 : 1) ||
        a.name.localeCompare(b.name),
    )
}
