import { BadRequestException } from '@nestjs/common';

/**
 * Media Library folders (Phase 4 M16, adapted from multi-tenant
 * `media-folders.ts` — tenant prefix/RLS removed, single-tenant).
 *
 * `Media.folder` is a LOGICAL path ('' = library root) and is
 * authoritative for browsing. The physical storage key and the
 * persisted URL are write-time placement only: moving/renaming a
 * folder never renames bytes and never changes a URL, because
 * products / storefront settings reference that URL.
 *
 * Built-in category roots (first segment, always listed):
 *   products — product / combo / category / variant images
 *   branding — logo, favicon, hero, OG, storefront-system images
 *   inbox    — inbox / live-chat attachments (Phase 6 fills this;
 *              root exists now so the tree matches MT from day one)
 * Anything else is a client-created custom folder (nested ≤5),
 * category `general` unless under a built-in root.
 *
 * Deliberately NOT media (never listed/served here): backups,
 * courier-settlement files, private namespaces, derivatives.
 */

export const MEDIA_CATEGORIES = [
  { id: 'products', label: 'Product images' },
  { id: 'branding', label: 'Branding' },
  { id: 'inbox', label: 'Inbox attachments' },
  { id: 'general', label: 'General' },
] as const;

export type MediaCategoryId = (typeof MEDIA_CATEGORIES)[number]['id'];

export const BUILTIN_CATEGORY_IDS = new Set<string>([
  'products',
  'branding',
  'inbox',
]);

/** First segments a folder may never use (escape/collision guards). */
export const RESERVED_FOLDER_SEGMENTS = new Set<string>([
  't',
  'tenants',
  'uploads',
  'api',
  'derivatives',
  'backups',
  'courier-settlement',
  'private-local',
  'private-r2',
]);

export const MAX_FOLDER_DEPTH = 5;
export const MAX_FOLDER_SEGMENT_LENGTH = 64;

const PRODUCT_ATTACHMENT_TYPES = new Set([
  'product',
  'combo',
  'category',
  'variant',
]);

function validateSegment(segment: string): void {
  if (
    segment.length < 1 ||
    segment.length > MAX_FOLDER_SEGMENT_LENGTH ||
    segment === '.' ||
    segment === '..' ||
    segment !== segment.trim() ||
    !/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(segment) ||
    /[.-]$/.test(segment)
  ) {
    throw new BadRequestException(
      `Invalid folder name "${segment}": use letters, numbers, spaces, "-" and "_", 1-${MAX_FOLDER_SEGMENT_LENGTH} characters`,
    );
  }
}

/**
 * Normalise a client-supplied folder path: '' (root) or `a/b/c`.
 * Throws on `..`, empty/oversize segments, depth >5 and reserved
 * first segments — a folder can never escape the library root.
 */
export function normalizeFolder(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new BadRequestException('Folder must be a string');
  }
  const raw = value.trim().replace(/\\/g, '/');
  if (raw === '' || raw === '/') return '';
  const segments = raw.split('/').filter((s) => s !== '');
  if (segments.length === 0) return '';
  if (segments.length > MAX_FOLDER_DEPTH) {
    throw new BadRequestException(
      `Folder is too deep (max ${MAX_FOLDER_DEPTH} levels)`,
    );
  }
  for (const segment of segments) validateSegment(segment);
  if (RESERVED_FOLDER_SEGMENTS.has(segments[0].toLowerCase())) {
    throw new BadRequestException(
      `Folder "${segments[0]}" is reserved — choose another name`,
    );
  }
  return segments.join('/');
}

export function isValidFolder(value: unknown): boolean {
  try {
    normalizeFolder(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Category of a media row: built-in root of its folder, else its
 * attachment types (legacy rows predate folders), else `general`.
 */
export function categoryOfMedia(
  folder: string | null | undefined,
  attachments?: { entityType: string }[] | null,
): MediaCategoryId {
  const first = (folder ?? '').split('/')[0];
  if (BUILTIN_CATEGORY_IDS.has(first)) return first as MediaCategoryId;
  for (const att of attachments ?? []) {
    if (PRODUCT_ATTACHMENT_TYPES.has(att.entityType)) return 'products';
    if (att.entityType === 'storefront') return 'branding';
  }
  return 'general';
}

export function categoryOfFolder(
  folder: string | null | undefined,
): MediaCategoryId {
  return categoryOfMedia(folder, null);
}
