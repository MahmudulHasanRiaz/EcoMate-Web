import { createFileRoute } from '@tanstack/react-router'
import { SalesChannelsPage } from '@/features/sales-channels'

export const Route = createFileRoute('/_authenticated/op/sales-channels/')({
  component: SalesChannelsPage,
})
