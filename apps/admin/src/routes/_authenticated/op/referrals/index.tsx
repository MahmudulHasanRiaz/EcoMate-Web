import { createFileRoute } from '@tanstack/react-router'
import { Referrals } from '@/features/referrals'
import { LicenseRouteGuard } from '@/components/license-route-guard'

function ReferralsRoute() {
  return (
    <LicenseRouteGuard feature="admin_referrals" title="Referrals">
      <Referrals />
    </LicenseRouteGuard>
  )
}

export const Route = createFileRoute('/_authenticated/op/referrals/')({
  component: ReferralsRoute,
})
