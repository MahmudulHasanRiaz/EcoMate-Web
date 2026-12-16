import { createFileRoute, useParams } from '@tanstack/react-router'
import { StoreDetailPage } from '@/features/sales-channels/store-detail'

function StoreDetailRoute() {
  const { id } = useParams({ from: '/_authenticated/op/sales-channels/stores/$id' })
  return <StoreDetailPage id={id} />
}

export const Route = createFileRoute('/_authenticated/op/sales-channels/stores/$id')({
  component: StoreDetailRoute,
})
