import { apiClient } from '@/lib/api-client'

export interface UserResponse {
  id: string
  firstName: string
  lastName: string
  username: string
  email: string
  phoneNumber: string
  status: string
  role: string
  createdAt: string
  updatedAt: string
}

export interface PaginatedResponse<T> {
  data: T[]
  meta: {
    total: number
    page: number
    perPage: number
    totalPages: number
  }
}

export interface UsersQuery {
  page?: number
  perPage?: number
  search?: string
  status?: string
  role?: string
  sort?: string
  order?: string
}

export interface BulkUpdateResult {
  message: string
  updated: number
  skipped: { id: string; reason: string }[]
}

export const usersApi = {
  list: (query?: UsersQuery) =>
    apiClient.get<PaginatedResponse<UserResponse>>('/users', { params: query }),

  get: (id: string) =>
    apiClient.get<UserResponse>(`/users/${id}`),

  create: (data: {
    firstName: string
    lastName: string
    username: string
    email: string
    phoneNumber: string
    password: string
    role: string
    }) => apiClient.post<UserResponse>('/users', data),

  update: (id: string, data: Partial<{
    firstName: string
    lastName: string
    username: string
    email: string
    phoneNumber: string
    status: string
    role: string
    password: string
    }>) => apiClient.put<UserResponse>(`/users/${id}`, data),

  // Accounts are never deleted from User Management — deactivation removes
  // access immediately while preserving the account and its history.
  deactivate: (id: string) =>
    apiClient.post<UserResponse>(`/users/${id}/deactivate`),

  reactivate: (id: string) =>
    apiClient.post<UserResponse>(`/users/${id}/reactivate`),

  bulkUpdate: (ids: string[], status: string) =>
    apiClient.post<BulkUpdateResult>('/users/bulk-update', { ids, status }),

  findByEmail: (email: string) =>
    apiClient.get<UserResponse>(`/users/by-email/${encodeURIComponent(email)}`),
}
