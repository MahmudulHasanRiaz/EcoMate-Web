import { createFileRoute } from '@tanstack/react-router'
import { SyncCenterPage } from '@/features/sales-channels/sync-center'

export const Route = createFileRoute('/_authenticated/op/sales-channels/sync-center')({
  component: SyncCenterPage,
})
