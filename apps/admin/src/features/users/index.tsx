import { useState } from 'react'
import type { PaginationState } from '@tanstack/react-table'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { useUsersQuery } from './hooks'
import { UsersDialogs } from './components/users-dialogs'
import { UsersPrimaryButtons } from './components/users-primary-buttons'
import { UsersProvider } from './components/users-provider'
import { UsersTable } from './components/users-table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { USER_ROLES } from './constants'
import { USER_STATUS_OPTIONS } from './user-status'
import { PageInfo } from '@/components/page-info'

export function Users() {
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  })
  const [roleFilter, setRoleFilter] = useState<string>('all_except_customer')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const { data, isLoading } = useUsersQuery({
    page: pagination.pageIndex + 1,
    perPage: pagination.pageSize,
    role: roleFilter,
    status: statusFilter === 'all' ? undefined : statusFilter,
  })

  const handleRoleChange = (val: string) => {
    setRoleFilter(val)
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }

  const handleStatusChange = (val: string) => {
    setStatusFilter(val)
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }

  return (
    <UsersProvider>
      <Header fixed>
        <GlobalSearchBar className='me-auto' />
        <ThemeSwitch />
        <ProfileDropdown />
      </Header>

      <Main className='flex flex-1 flex-col gap-4 sm:gap-4'>
        <div className='flex flex-wrap items-end justify-between gap-2'>
          <div className='flex items-center gap-1.5'>
            <h2 className='text-xl font-bold tracking-tight'>User List</h2>
            </div>
          <UsersPrimaryButtons />
        </div>

        <div className='flex items-center gap-2'>
          <Select value={roleFilter} onValueChange={handleRoleChange}>
            <SelectTrigger className='w-full sm:w-[240px]'>
              <SelectValue placeholder='Select Role' />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all_except_customer'>All (Customer Excluded)</SelectItem>
              <SelectItem value='all'>All Users</SelectItem>
              {USER_ROLES.map((r) => (
                <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={handleStatusChange}>
            <SelectTrigger className='w-[180px]'>
              <SelectValue placeholder='Select Status' />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>All Statuses</SelectItem>
              {USER_STATUS_OPTIONS.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <UsersTable
          data={data?.data || []}
          pageCount={data?.meta?.totalPages || 0}
          pagination={pagination}
          onPaginationChange={setPagination}
          isLoading={isLoading}
        />
      </Main>

      <UsersDialogs />
    </UsersProvider>
  )
}
