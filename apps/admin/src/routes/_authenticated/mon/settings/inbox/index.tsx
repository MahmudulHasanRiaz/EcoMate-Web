import { createFileRoute } from '@tanstack/react-router'
import { InboxSettings } from '@/features/inbox/settings'

export const Route = createFileRoute('/_authenticated/mon/settings/inbox/')({
  component: InboxSettings,
})
