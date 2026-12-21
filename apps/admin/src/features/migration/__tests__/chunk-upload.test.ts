import { describe, expect, it } from 'vitest'
import {
  chunkRange,
  formatCountdown,
  isPrivateHost,
  parseMigrationUrl,
  passphraseStrength,
  planChunks,
  receivedFromBitmap,
  redirectsToCsv,
  uploadPercent,
} from '../chunk-upload'

describe('planChunks (resume)', () => {
  it('skips chunks the server already received', () => {
    const plan = planChunks(100, 30, [0, 2])
    expect(plan.totalChunks).toBe(4)
    expect(plan.missing).toEqual([1, 3])
    expect(plan.receivedBytes).toBe(60)
  })

  it('counts a short last chunk correctly', () => {
    const plan = planChunks(100, 30, [3])
    expect(plan.receivedBytes).toBe(10)
    expect(chunkRange(3, 100, 30)).toEqual({ start: 90, end: 100 })
  })

  it('ignores out-of-range and duplicate received indexes', () => {
    const plan = planChunks(60, 30, [0, 0, 5, -1])
    expect(plan.missing).toEqual([1])
    expect(plan.receivedBytes).toBe(30)
  })

  it('empty file has no chunks', () => {
    expect(planChunks(0, 30, [])).toEqual({
      totalChunks: 0,
      missing: [],
      receivedBytes: 0,
    })
  })
})

describe('receivedFromBitmap', () => {
  it('accepts index list, 0/1 array, and bitmap string', () => {
    expect(receivedFromBitmap([0, 3])).toEqual([0, 3])
    expect(receivedFromBitmap([1, 0, 1])).toEqual([0, 2])
    expect(receivedFromBitmap('101')).toEqual([0, 2])
    expect(receivedFromBitmap(undefined)).toEqual([])
  })
})

describe('parseMigrationUrl', () => {
  it('extracts origin and code from the fragment', () => {
    expect(
      parseMigrationUrl('https://shop.example.com/migration/claim#code=ecomig_abc'),
    ).toEqual({
      sourceUrl: 'https://shop.example.com',
      code: 'ecomig_abc',
      isPrivate: false,
    })
  })

  it('rejects missing/foreign codes and plain http public hosts', () => {
    expect(parseMigrationUrl('https://shop.example.com/migration/claim')).toBeNull()
    expect(
      parseMigrationUrl('https://shop.example.com/#code=other_abc'),
    ).toBeNull()
    expect(
      parseMigrationUrl('http://shop.example.com/#code=ecomig_abc'),
    ).toBeNull()
    expect(parseMigrationUrl('not a url')).toBeNull()
  })

  it('flags private-network sources for explicit confirmation', () => {
    expect(
      parseMigrationUrl('http://192.168.1.5:4000/migration/claim#code=ecomig_x')
        ?.isPrivate,
    ).toBe(true)
    expect(isPrivateHost('10.0.0.2')).toBe(true)
    expect(isPrivateHost('172.16.0.9')).toBe(true)
    expect(isPrivateHost('172.32.0.9')).toBe(false)
    expect(isPrivateHost('shop.example.com')).toBe(false)
  })
})

describe('passphraseStrength', () => {
  it('scores length and character classes', () => {
    expect(passphraseStrength('')).toBe(0)
    expect(passphraseStrength('short')).toBe(0)
    expect(passphraseStrength('abcdefghijkl')).toBe(1)
    expect(passphraseStrength('Abcdefghijk1!xyz')).toBe(4)
  })
})

describe('misc helpers', () => {
  it('uploadPercent clamps', () => {
    expect(uploadPercent(50, 100)).toBe(50)
    expect(uploadPercent(150, 100)).toBe(100)
    expect(uploadPercent(0, 0)).toBe(100)
  })

  it('formatCountdown', () => {
    const now = new Date('2026-12-21T00:00:00Z').getTime()
    expect(formatCountdown('2026-12-21T05:23:00Z', now)).toBe('5h 23m')
    expect(formatCountdown('2026-12-20T23:00:00Z', now)).toBe('0m')
  })

  it('redirectsToCsv escapes cells', () => {
    expect(
      redirectsToCsv([{ from: '/a,b', to: '/c"d' }]),
    ).toBe('from,to\n"/a,b","/c""d"')
  })
})
