import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { apiClient } from '@/lib/api-client'
import { useLicenseStore } from '@/stores/license-store'

interface LicenseStatusResponse {
  active: boolean
  state: string
  features: string[]
  message: string
  code: string | null
}

interface FeaturesContextType {
  features: string[]
  hasFeature: (key: string) => boolean
  loading: boolean
  error: string | null
}

const FeaturesContext = createContext<FeaturesContextType>({
  features: [],
  hasFeature: () => false,
  loading: true,
  error: null,
})

export function FeaturesProvider({ children }: { children: React.ReactNode }) {
  // Single source of truth is the licence store: a sync / demo-provision /
  // cross-tab change purges it, and this provider must reflect that
  // immediately. The previous once-on-mount fetch kept removed features
  // usable for the whole session.
  const features = useLicenseStore((s) => s.features)
  const loaded = useLicenseStore((s) => s.loaded)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (useLicenseStore.getState().loaded) return
    let cancelled = false
    apiClient
      .get<LicenseStatusResponse>('/license/status')
      .then((res) => {
        if (cancelled) return
        useLicenseStore.getState().setFeatures(res.data.features || [])
      })
      .catch((err) => {
        if (cancelled) return
        setError(err?.message || 'Failed to load license status')
      })
    return () => { cancelled = true }
  }, [])

  const hasFeature = useCallback(
    (key: string) => features.includes('*') || features.includes(key),
    [features],
  )

  return (
    <FeaturesContext value={{ features, hasFeature, loading: !loaded && !error, error }}>
      {children}
    </FeaturesContext>
  )
}

export const useFeatures = () => useContext(FeaturesContext)
