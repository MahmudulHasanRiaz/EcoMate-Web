import { createFileRoute } from '@tanstack/react-router'
import { UnifiedInbox } from '@/features/inbox'

export const Route = createFileRoute('/_authenticated/op/inbox/')({
  component: UnifiedInbox,
})
