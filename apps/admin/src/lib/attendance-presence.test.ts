import { describe, expect, it } from 'vitest'
import { loadCachedClockApplicability } from './attendance-presence'

const storage = (value: string | null) => ({ getItem: () => value })

describe('loadCachedClockApplicability', () => {
  it('cached clock user resolves true synchronously (first paint)', () => {
    expect(loadCachedClockApplicability(storage('1'))).toBe(true)
  })
  it('cached non-clock user (incl. HR module absent) resolves false', () => {
    expect(loadCachedClockApplicability(storage('0'))).toBe(false)
  })
  it('first visit is unknown (null) so header reserves skeleton slot', () => {
    expect(loadCachedClockApplicability(storage(null))).toBeNull()
    expect(loadCachedClockApplicability(storage('junk'))).toBeNull()
    expect(loadCachedClockApplicability(null)).toBeNull()
  })
})
