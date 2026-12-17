import { create } from 'zustand'

const EVERYTHING_FEATURE = '*'
const PREV_FEATURES_KEY = 'ecomate_previous_features'
const FEATURES_CACHE_KEY = 'eco_mate_features'

function loadFromStorage(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveToStorage(key: string, features: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(features.sort()))
  } catch { /* ignore */ }
}

interface LicenseStore {
  features: string[]
  previousFeatures: string[]
  loaded: boolean
  setFeatures: (features: string[], opts?: { verified?: boolean }) => { added: string[]; removed: string[] }
  hasFeature: (key: string) => boolean
  clearPreviousFeatures: () => void
}

export const useLicenseStore = create<LicenseStore>((set, get) => ({
  features: loadFromStorage(FEATURES_CACHE_KEY),
  previousFeatures: loadFromStorage(PREV_FEATURES_KEY),
  loaded: false,
  setFeatures: (features, opts) => {
    const prev = get().previousFeatures
    const sorted = [...features].sort()
    const prevSorted = [...prev].sort()

    const added = prev.length > 0
      ? features.filter(f => !prevSorted.includes(f))
      : []
    const removed = prev.length > 0
      ? prev.filter(f => !sorted.includes(f))
      : []

    saveToStorage(FEATURES_CACHE_KEY, features)
    saveToStorage(PREV_FEATURES_KEY, features)
    // Unverified = inline-script prefetch captured at bundle load. It may
    // predate a licence downgrade, so it must NOT mark the store loaded:
    // route guards render nothing until a fresh /license/status (or a
    // sync / cross-tab update) verifies the feature set. Otherwise the
    // first navigation after a downgrade shows the stale page.
    // hasFeature gets a NEW identity on every setFeatures: subscribers
    // selecting only s.hasFeature otherwise never re-render when the
    // feature set changes (stable function reference), leaving removed
    // features usable on already-mounted pages.
    set({
      features,
      previousFeatures: features,
      loaded: opts?.verified === false ? get().loaded : true,
      hasFeature: (key: string) => {
        const current = get().features
        return current.includes(EVERYTHING_FEATURE) || current.includes(key)
      },
    })
    return { added, removed }
  },
  hasFeature: (key) => {
    const features = get().features
    return features.includes(EVERYTHING_FEATURE) || features.includes(key)
  },
  clearPreviousFeatures: () => {
    saveToStorage(PREV_FEATURES_KEY, [])
    set({ previousFeatures: [] })
  },
}))
