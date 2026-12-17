import type { ReactNode } from 'react'
import { useLicenseStore } from '@/stores/license-store'

/**
 * Direct-route licence guard. Sidebar hiding is not a guard: typing the
 * URL rendered the page shell (spinner / usable UI) for features removed
 * from the licence, while the backend correctly 403'd its API calls.
 * Until the licence status has loaded we render nothing (never the
 * shell, never a false lock); once loaded, a missing feature shows the
 * locked + upgrade state instead of the feature.
 */
export function LicenseRouteGuard({
  feature,
  title,
  children,
}: {
  feature: string
  title: string
  children: ReactNode
}) {
  const loaded = useLicenseStore((s) => s.loaded)
  const hasFeature = useLicenseStore((s) => s.hasFeature)

  if (!loaded) return null
  if (!hasFeature(feature)) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
        <p className="text-lg font-medium">{title}</p>
        <p className="text-sm">This feature is not available in your current plan.</p>
        <a
          href={`/license-denied?feature=${feature}`}
          className="mt-3 text-sm font-medium text-primary hover:underline"
        >
          Upgrade
        </a>
      </div>
    )
  }
  return <>{children}</>
}
