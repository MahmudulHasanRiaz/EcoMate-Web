/**
 * Client brand colour as the admin accent + pre-paint theme (simplified
 * single-tenant version of the multi-tenant brand accent).
 *
 * Source: Settings → Branding `brand_primary`, served as
 * `colors.primary` by GET /system-settings/branding (empty string when
 * the client has not configured one). Configured colour only: absent or
 * invalid means NOTHING is applied and the theme.css default accent
 * stands. Semantic colours (destructive / success / warning / info) are
 * never touched, and logo treatment is untouched.
 *
 * No-flash: the index.html boot script paints the theme class and the
 * raw --brand-accent from the previous visit's cached branding payload
 * before first paint; main.tsx then calls applyInitialThemeClass() +
 * applyCachedBrandPaint() before React renders (derived tones come from
 * brandAccentVars here — one implementation), and refreshBrandPaint()
 * revalidates against the API so a colour change lands on the next
 * load at the latest, and on this load when the cache was empty.
 */

/** Branding payload cached by the index.html boot script. */
export const BRANDING_CACHE_KEY = 'admin_branding'
/** Session prefetch payload cached by the index.html boot script. */
export const PREFETCH_CACHE_KEY = 'admin_prefetch'

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

/** Validated brand hex, or null when absent/invalid (absent = default). */
export function resolveBrandPrimary(
  raw: string | null | undefined,
): string | null {
  const value = raw?.trim()
  return value && HEX.test(value) ? value : null
}

type Rgb = [number, number, number]

function hexToRgb(hex: string): Rgb {
  const h =
    hex.length === 4
      ? hex
          .slice(1)
          .split('')
          .map((c) => c + c)
          .join('')
      : hex.slice(1)
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}

function rgbLuminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [rgbLuminance(a), rgbLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * On-brand foreground for the SOLID brand primary. Black or white,
 * whichever contrasts more — for any colour the better of the two is
 * always >= ~4.58:1 (WCAG AA), in both themes, because the primary
 * background itself does not change per theme.
 */
export function onBrandForeground(brand: string): string {
  const rgb = hexToRgb(brand)
  return contrastRatio([0, 0, 0], rgb) >= contrastRatio([0xff, 0xff, 0xff], rgb)
    ? '#000000'
    : '#ffffff'
}

/**
 * The CSS variables the brand accent owns. Nothing semantic is listed.
 * Returns null when no valid colour is configured — callers must then
 * leave the theme.css defaults alone. Derived tones mix the brand
 * toward the theme ink (--ink in theme.css) so brand text darkens on
 * light and lightens on dark.
 */
export function brandAccentVars(
  raw: string | null | undefined,
): Record<string, string> | null {
  const brand = resolveBrandPrimary(raw)
  if (!brand) return null
  const onBrand = onBrandForeground(brand)
  const ink = `color-mix(in srgb, ${brand} 62%, var(--ink))`
  const soft = `color-mix(in srgb, ${brand} 20%, var(--surface))`
  const ring = `color-mix(in srgb, ${brand} 75%, var(--ink))`
  return {
    '--brand-accent': brand,
    '--primary': brand,
    '--primary-foreground': onBrand,
    '--primary-soft': soft,
    '--primary-ink': ink,
    '--ring': ring,
    '--accent': soft,
    '--accent-foreground': ink,
    '--sidebar-primary': brand,
    '--sidebar-primary-foreground': onBrand,
    '--sidebar-accent': soft,
    '--sidebar-accent-foreground': ink,
    '--sidebar-ring': ring,
  }
}

function readJson(storage: Storage | undefined, key: string): unknown {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/**
 * The branding payload cached on the previous visit, in the shape
 * GET /system-settings/branding returns. localStorage first (written on
 * every load by the boot script), then the session prefetch.
 */
export function cachedBrandingPayload(): unknown {
  if (typeof window === 'undefined') return null
  const stored = readJson(window.localStorage, BRANDING_CACHE_KEY)
  if (stored && typeof stored === 'object') return stored
  const prefetch = readJson(window.sessionStorage, PREFETCH_CACHE_KEY) as {
    branding?: unknown
  } | null
  return prefetch && typeof prefetch.branding === 'object'
    ? prefetch.branding
    : null
}

/** Configured brand primary from the cache; null when absent/invalid. */
export function cachedBrandPrimary(): string | null {
  const payload = cachedBrandingPayload() as {
    colors?: { primary?: unknown }
  } | null
  const raw = payload?.colors?.primary
  return typeof raw === 'string' ? resolveBrandPrimary(raw) : null
}

/** Apply a brand colour to :root. No-op when absent/invalid. */
export function applyBrandPrimary(raw: string | null | undefined): void {
  if (typeof document === 'undefined') return
  const vars = brandAccentVars(raw)
  if (!vars) return
  const root = document.documentElement
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value)
  }
}

/**
 * Apply the cached client accent to :root before React renders. No
 * cache (first ever visit) or no configured colour means nothing to
 * apply — the theme.css default stands until the API answers.
 */
export function applyCachedBrandPaint(): void {
  applyBrandPrimary(cachedBrandPrimary())
}

/**
 * Revalidate the accent against the API (same endpoint + api-base rule
 * as the index.html boot script) and refresh the cache. Fire-and-forget:
 * any failure keeps whatever is already painted.
 */
export async function refreshBrandPaint(): Promise<void> {
  if (typeof window === 'undefined') return
  try {
    const apiBase =
      (window as { __API_URL__?: string }).__API_URL__ ??
      (window.location.hostname.indexOf('localhost') === -1
        ? '/api'
        : 'http://localhost:4000/api')
    const res = await fetch(`${apiBase}/system-settings/branding`, {
      credentials: 'include',
      cache: 'no-store',
    })
    if (!res.ok) return
    const data = (await res.json()) as {
      colors?: { primary?: unknown }
    } | null
    if (!data || typeof data !== 'object') return
    try {
      window.localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify(data))
    } catch {
      /* cache is best-effort */
    }
    const raw = data.colors?.primary
    if (typeof raw === 'string') applyBrandPrimary(raw)
  } catch {
    /* keep defaults */
  }
}

const THEME_COOKIE = 'vite-ui-theme'

/** The theme this page will start in, resolved from the cookie + OS. */
export function resolveInitialTheme(
  cookieValue: string | null,
  prefersDark: boolean,
): 'light' | 'dark' {
  if (cookieValue === 'dark') return 'dark'
  if (cookieValue === 'light') return 'light'
  return prefersDark ? 'dark' : 'light'
}

/**
 * Paint the theme class before React mounts, so the first painted frame
 * is already the final theme (no dark-mode flash). The index.html boot
 * script mirrors this for the boot skeleton; ThemeProvider owns the
 * same rule once React is running.
 */
export function applyInitialThemeClass(): void {
  if (typeof document === 'undefined') return
  const cookie = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${THEME_COOKIE}=`))
  const value = cookie
    ? decodeURIComponent(cookie.slice(THEME_COOKIE.length + 1))
    : null
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const theme = resolveInitialTheme(value, prefersDark)
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(theme)
  root.style.colorScheme = theme
}
