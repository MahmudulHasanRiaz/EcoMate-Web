import { createFileRoute } from '@tanstack/react-router'
import { ActivityLogs } from '@/features/activity-logs'
import { useLicenseStore } from '@/stores/license-store'

const FEATURE = 'admin_activity_logs'

function ActivityLogsRoute() {
  const loaded = useLicenseStore((s) => s.loaded)
  const hasFeature = useLicenseStore((s) => s.hasFeature)

  if (!loaded) return null
  if (!hasFeature(FEATURE)) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
        <p className="text-lg font-medium">Activity Logs</p>
        <p className="text-sm">This feature is not available in your current plan.</p>
        <a
          href={`/license-denied?feature=${FEATURE}`}
          className="mt-3 text-sm font-medium text-primary hover:underline"
        >
          Upgrade
        </a>
      </div>
    )
  }
  return <ActivityLogs />
}

export const Route = createFileRoute('/_authenticated/mon/activity-logs/')({
  component: ActivityLogsRoute,
})
