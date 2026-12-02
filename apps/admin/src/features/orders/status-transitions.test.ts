import { describe, expect, it } from 'vitest'
import { isCanonicalOrderStatus, resolveAllowedStatuses } from './status-transitions'

const statusList = [
  { id: 's-packed', name: 'Packed', nextStatuses: ['s-cancelled'] },
  { id: 's-hold', name: 'Packing Hold', nextStatuses: [] },
  { id: 's-cancelled', name: 'Cancelled', nextStatuses: [] },
]

describe('isCanonicalOrderStatus', () => {
  it('marks code-owned statuses as canonical and leaves custom statuses editable', () => {
    expect(isCanonicalOrderStatus('Packing Hold')).toBe(true)
    expect(isCanonicalOrderStatus('Packed')).toBe(true)
    expect(isCanonicalOrderStatus('Custom Review')).toBe(false)
  })
})

describe('resolveAllowedStatuses', () => {
  it('offers Cancelled for Packing Hold from the gate-aligned payload ids', () => {
    // The status-list row above is stale (nextStatuses []); the order
    // payload ids are backend-derived and remain the authority.
    const allowed = resolveAllowedStatuses(
      ['s-packed', 's-cancelled'],
      statusList,
    )

    expect(allowed.map((s) => s.name)).toEqual(['Packed', 'Cancelled'])
  })

  it('does not offer Cancelled for Packed payload ids', () => {
    const allowed = resolveAllowedStatuses(['s-hold'], statusList)

    expect(allowed.map((s) => s.name)).toEqual(['Packing Hold'])
  })

  it('ignores malformed payload ids', () => {
    expect(resolveAllowedStatuses(null, statusList)).toEqual([])
    expect(resolveAllowedStatuses(['missing'], statusList)).toEqual([])
  })
})
