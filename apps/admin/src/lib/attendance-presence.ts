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
 * Cached in localStorage so the layout does not swap after first paint
 * on reload while the profile probe is in flight.
 */
const KEY = 'eco_mate_clock_applicable'

function loadCached(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

interface AttendancePresenceState {
  clockApplicable: boolean
  setClockApplicable: (value: boolean) => void
}

export const useAttendancePresence = create<AttendancePresenceState>()(
  (set) => ({
    clockApplicable: loadCached(),
    setClockApplicable: (value) => {
      try {
        localStorage.setItem(KEY, value ? '1' : '0')
      } catch {
        /* ignore */
      }
      set({ clockApplicable: value })
    },
  }),
)
