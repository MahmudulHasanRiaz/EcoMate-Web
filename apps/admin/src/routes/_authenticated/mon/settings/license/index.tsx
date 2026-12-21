import { LicenseSettings } from '@/features/settings/license'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { canAccessLicense } from '@/lib/license-access'

/**
 * License & Plan is admin/superadmin or manage_license preset only
 * (Boss 2026-12-21) — direct URL access by other roles bounces to
 * general settings instead of rendering a page whose API would 403.
 */
function LicenseRoute() {
  const user = useAuthStore((s) => s.auth.user)
  if (user && !canAccessLicense(user.role, user.permissions)) {
    return <Navigate to='/mon/settings/general' replace />
  }
  return <LicenseSettings />
}

export const Route = createFileRoute('/_authenticated/mon/settings/license/')({
  component: LicenseRoute,
})
