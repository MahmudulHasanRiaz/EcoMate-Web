import { createFileRoute } from '@tanstack/react-router'
import { MarketingAttribution } from '@/features/marketing/attribution'
import { LicenseRouteGuard } from '@/components/license-route-guard'

function MarketingAttributionRoute() {
  return (
    <LicenseRouteGuard feature="marketing_attribution" title="Marketing Attribution">
      <MarketingAttribution />
    </LicenseRouteGuard>
  )
}

export const Route = createFileRoute('/_authenticated/op/marketing/attribution/')({
  component: MarketingAttributionRoute,
})
