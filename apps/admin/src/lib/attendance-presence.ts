import { create } from 'zustand'

/**
 * Whether the attendance clock is actually applicable to this account
 * (employee + app attendance allowed). The clock widget is the only
 * writer; header/sidebar read it to place the account widget:
 *  - desktop: clock + account side by side in the header;
 *  - mobile with clock: clock takes the header spot, account moves to
 *    the sidebar bottom (no crowding);
 *  - mobile without clock: account stays in the header — the spot is
 *    never dead empty space and the account is always reachable.
 *
 * Tri-state for deterministic first paint (Boss 2026-12-21 — no
 * account-then-clock swap on reload):
 *  - `true`/`false`: known, from the localStorage cache written by the
 *    last settled probe, read synchronously at store creation so the
 *    very first render already places the right widget;
 *  - `null`: truly unknown (first visit / cleared storage) — the
 *    header reserves the exact slot with a neutral skeleton until the
 *    probe settles, then the result is cached.
 * The writer must only publish SETTLED results: publishing `false`
 * while the profile probe is still in flight poisons the cache and
 * recreates the swap on every reload.
 */
const KEY = 'eco_mate_clock_applicable'

export type ClockApplicability = boolean | null

export function loadCachedClockApplicability(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof localStorage !== 'undefined' ? localStorage : undefined,
): ClockApplicability {
  try {
    const raw = storage?.getItem(KEY)
    if (raw === '1') return true
    if (raw === '0') return false
    return null
  } catch {
    return null
  }
}

interface AttendancePresenceState {
  clockApplicable: ClockApplicability
  setClockApplicable: (value: boolean) => void
}

export const useAttendancePresence = create<AttendancePresenceState>()(
  (set) => ({
    clockApplicable: loadCachedClockApplicability(),
    setClockApplicable: (value) => {
      try {
        localStorage.setItem(KEY, value ? '1' : '0')
      } catch {
        /* ignore */
      }
      set((s) =>
        s.clockApplicable === value ? s : { clockApplicable: value },
      )
    },
  }),
)
