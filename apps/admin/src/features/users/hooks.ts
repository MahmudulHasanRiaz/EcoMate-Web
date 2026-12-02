import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { usersApi, type UsersQuery } from './api'
import { bulkUpdateToast } from './user-status'

export function useUsersQuery(query: UsersQuery) {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['users', query],
    queryFn: () => usersApi.list(query).then((r) => r.data),
  })
  return { data, isLoading, isError, error }
}

export function useUserMutations() {
  const queryClient = useQueryClient()

  const invalidateUsers = (id?: string) => {
    queryClient.invalidateQueries({ queryKey: ['users'] })
    if (id) queryClient.invalidateQueries({ queryKey: ['user', id] })
  }

  const createUser = useMutation({
    mutationFn: usersApi.create,
    onSuccess: () => {
      toast.success('User created successfully')
      invalidateUsers()
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to create user')
    },
  })

  const updateUser = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      usersApi.update(id, data),
    onSuccess: (_data, variables) => {
      toast.success('User updated successfully')
      invalidateUsers(variables.id)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to update user')
    },
  })

  const deactivateUser = useMutation({
    mutationFn: (id: string) => usersApi.deactivate(id),
    onSuccess: (_data, id) => {
      toast.success('User deactivated')
      invalidateUsers(id)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to deactivate user')
    },
  })

  const reactivateUser = useMutation({
    mutationFn: (id: string) => usersApi.reactivate(id),
    onSuccess: (_data, id) => {
      toast.success('User reactivated')
      invalidateUsers(id)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to reactivate user')
    },
  })

  const bulkUpdateUsers = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: string }) =>
      usersApi.bulkUpdate(ids, status),
    onSuccess: (response) => {
      const { kind, message } = bulkUpdateToast(response.data)
      toast[kind](message)
      invalidateUsers()
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to update users')
    },
  })

  return { createUser, updateUser, deactivateUser, reactivateUser, bulkUpdateUsers }
}
