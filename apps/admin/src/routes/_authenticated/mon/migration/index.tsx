import { createFileRoute } from '@tanstack/react-router'
import { MigrationPage } from '@/features/migration/migration-index'

export const Route = createFileRoute('/_authenticated/mon/migration/')({
  component: MigrationPage,
})
