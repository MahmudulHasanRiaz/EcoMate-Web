import type { MigrationRedirect } from './types'

/**
 * Pure chunk planning for the resumable .ecomate upload. Kept free of
 * network/DOM so the resume rule (skip chunks the server already has)
 * is unit-testable without a browser upload.
 */
export interface ChunkPlan {
  totalChunks: number
  /** Indexes still to send, ascending. */
  missing: number[]
  /** Bytes the server already holds (received chunks, last may be short). */
  receivedBytes: number
}

export function chunkRange(
  index: number,
  size: number,
  chunkSize: number,
): { start: number; end: number } {
  const start = index * chunkSize
  return { start, end: Math.min(start + chunkSize, size) }
}

export function planChunks(
  size: number,
  chunkSize: number,
  received: number[],
): ChunkPlan {
  if (chunkSize <= 0) throw new Error('chunkSize must be positive')
  const totalChunks = size === 0 ? 0 : Math.ceil(size / chunkSize)
  const have = new Set(
    received.filter((i) => Number.isInteger(i) && i >= 0 && i < totalChunks),
  )
  const missing: number[] = []
  let receivedBytes = 0
  for (let i = 0; i < totalChunks; i++) {
    if (have.has(i)) {
      const { start, end } = chunkRange(i, size, chunkSize)
      receivedBytes += end - start
    } else {
      missing.push(i)
    }
  }
  return { totalChunks, missing, receivedBytes }
}

export function uploadPercent(sentBytes: number, size: number): number {
  if (size <= 0) return 100
  return Math.min(100, Math.max(0, Math.round((sentBytes / size) * 100)))
}

/** "5h 23m" / "12m" / "expired" — unit letters stay, label is translated. */
export function formatCountdown(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now
  if (!Number.isFinite(ms) || ms <= 0) return '0m'
  const minutes = Math.ceil(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function redirectsToCsv(redirects: MigrationRedirect[]): string {
  const rows = redirects.map((r) => `${csvCell(r.from)},${csvCell(r.to)}`)
  return ['from,to', ...rows].join('\n')
}

/** Normalise a received-chunk report: index list, 0/1 array, or bitmap string. */
export function receivedFromBitmap(
  value: number[] | string | undefined,
): number[] {
  if (!value) return []
  if (typeof value === 'string') {
    return [...value].flatMap((c, i) => (c === '1' ? [i] : []))
  }
  // A 0/1 array is a bitmap; anything else is an index list.
  if (value.length > 0 && value.every((v) => v === 0 || v === 1)) {
    return value.flatMap((v, i) => (v === 1 ? [i] : []))
  }
  return value
}

/** Private/loopback/LAN host — SSRF guard needs explicit confirm (§15). */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local')) return true
  if (host === '::1' || host.startsWith('fe80:')) return true
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  )
}

/** Parse a pasted migration URL: source origin + code from the fragment.
 *  HTTPS required, except a private-network source the admin confirms. */
export function parseMigrationUrl(
  raw: string,
): { sourceUrl: string; code: string; isPrivate: boolean } | null {
  try {
    const url = new URL(raw.trim())
    const isPrivate = isPrivateHost(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isPrivate))
      return null
    const code = new URLSearchParams(url.hash.replace(/^#/, '')).get('code')
    if (!code || !code.startsWith('ecomig_')) return null
    return { sourceUrl: url.origin, code, isPrivate }
  } catch {
    return null
  }
}

/** 0–4 passphrase strength for the meter (spec §6.5, min 12 chars). */
export function passphraseStrength(passphrase: string): number {
  if (!passphrase) return 0
  let score = 0
  if (passphrase.length >= 12) score++
  if (passphrase.length >= 16) score++
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) =>
    re.test(passphrase),
  ).length
  if (classes >= 3) score++
  if (classes === 4 && passphrase.length >= 14) score++
  return Math.min(4, score)
}
