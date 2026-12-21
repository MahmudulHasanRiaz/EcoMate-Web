/**
 * Who may see License & Plan (Boss 2026-12-21): role admin/superadmin,
 * or anyone granted the `manage_license` permission through an HR access
 * preset. `manage_license` is the catalogue key (permission-catalogue
 * module `license`, extra verb `manage`) and the exact key the backend
 * license controller guards with @Permissions('manage_license') — the
 * UI gate mirrors the API gate. NOT a licence feature flag.
 */
export function canAccessLicense(
  role: string | undefined | null,
  permissions: readonly string[] | undefined | null,
): boolean {
  if (role === 'admin' || role === 'superadmin' || role === 'super_admin') {
    return true
  }
  return !!permissions?.some((p) => p === 'manage_license' || p === '*')
}
