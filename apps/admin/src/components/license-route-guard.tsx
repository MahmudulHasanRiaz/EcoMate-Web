import type { ReactNode } from 'react'
import { useLocation } from '@tanstack/react-router'
import { useLicenseStore } from '@/stores/license-store'
import { licenseFeatureForPath } from './license-route-map'
import { featureLabel } from '@/lib/feature-label'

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
      <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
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

/**
 * Central guard for the authenticated layout: resolves the current
 * pathname through the route->feature map and locks direct URLs for
 * unlicensed features. Exempt routes render untouched.
 */
export function LicensePathGuard({ children }: { children: ReactNode }) {
  const pathname = useLocation({ select: (location) => location.pathname })
  const feature = licenseFeatureForPath(pathname)
  if (!feature) return <>{children}</>
  return (
    <LicenseRouteGuard feature={feature} title={`${featureLabel(feature)} is locked`}>
      {children}
    </LicenseRouteGuard>
  )
}
