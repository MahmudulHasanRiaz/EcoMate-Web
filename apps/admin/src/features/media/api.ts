import { apiClient } from '@/lib/api-client'
import type { MediaFolderNode } from './folders'

export interface MediaResponse {
  id: string
  filename: string
  url: string
  mimeType: string
  size: number
  alt?: string | null
  width?: number | null
  height?: number | null
  hash?: string | null
  sourceUrl?: string | null
  processingStatus?: 'UPLOADED' | 'PROCESSING' | 'READY' | 'FAILED' | null
  folder?: string
  category?: 'products' | 'branding' | 'inbox' | 'general'
  derivativeManifest?: Record<string, string> | null
  blurUrl?: string | null
  createdAt: string
  attachments?: { entityType: string; entityId: string }[]
  _count?: { attachments: number }
}

export interface PaginatedResponse<T> {
  data: T[]
  meta: { total: number; page: number; perPage: number; totalPages: number }
}

export interface UploadResult {
  id: string
  url: string
  filename: string
  size: number
  mimeType: string
}

export interface BulkUploadEntry extends Partial<UploadResult> {
  ok: boolean
  error?: string
  originalname: string
}

export const mediaApi = {
  list: (query?: {
    page?: number
    perPage?: number
    search?: string
    type?: string
    attached?: string
    folder?: string
    category?: string
  }) =>
    apiClient.get<PaginatedResponse<MediaResponse>>('/media', { params: query }),
  get: (id: string) => apiClient.get<MediaResponse>(`/media/${id}`),
  folders: () =>
    apiClient.get<{ folders: MediaFolderNode[]; rootFileCount: number }>(
      '/media/folders',
    ),
  createFolder: (path: string) =>
    apiClient.post<{ path: string }>('/media/folders', { path }),
  renameFolder: (from: string, to: string) =>
    apiClient.patch<{ path: string }>('/media/folders', { from, to }),
  deleteFolder: (path: string) =>
    apiClient.delete<{ message: string }>('/media/folders', {
      params: { path },
    }),
  move: (id: string, folder: string) =>
    apiClient.patch<MediaResponse>(`/media/${id}/move`, { folder }),
  getAttachments: (id: string) =>
    apiClient.get<{ entityType: string; entityId: string; entityName: string }[]>(
      `/media/${id}/attachments`,
    ),
  updateMeta: (id: string, dto: { alt?: string }) =>
    apiClient.patch<MediaResponse>(`/media/${id}`, dto),
  delete: (id: string, force = false) =>
    apiClient.delete(`/media/${id}${force ? '?force=true' : ''}`),
  bulkDelete: (ids: string[]) =>
    apiClient.post<{ succeeded: number; failed: number }>('/media/bulk-delete', { ids }),
  migrateOrphans: () =>
    apiClient.post<{ scanned: number; migrated: number; failed: number }>(
      '/media/migrate-orphans',
    ),
  reprocess: (id: string) =>
    apiClient.post<void>(`/media/${id}/reprocess`),
  reprocessFailed: (batchSize?: number) =>
    apiClient.post<{ queued: number }>('/media/reprocess-failed', { batchSize }),
  backfill: (batchSize?: number) =>
    apiClient.post<{ queued: number }>('/media/backfill', { batchSize }),
  recoverStuck: (sinceMinutes?: number) =>
    apiClient.post<{ recovered: number }>('/media/recover-stuck', { sinceMinutes }),
}

export const uploadApi = {
  file: (
    file: File,
    opts?: {
      filename?: string
      alt?: string
      folder?: string
      onProgress?: (pct: number) => void
    },
  ) => {
    const fd = new FormData()
    fd.append('file', file)
    if (opts?.filename) fd.append('filename', opts.filename)
    if (opts?.alt) fd.append('alt', opts.alt)
    if (opts?.folder) fd.append('folder', opts.folder)
    return apiClient.post<UploadResult>('/upload/image', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      // Uploads ride on whatever network the client has — a 15s default
      // timeout silently kills large/slow uploads. Give each file 2 minutes.
      timeout: 120_000,
      onUploadProgress: opts?.onProgress
        ? (e) => {
            if (e.total) opts.onProgress!(Math.round((e.loaded / e.total) * 100))
          }
        : undefined,
    })
  },
  bulk: (files: File[]) => {
    const fd = new FormData()
    for (const f of files) fd.append('files', f)
    return apiClient.post<{ data: BulkUploadEntry[] }>('/upload/images', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300_000,
    })
  },
  fromUrl: (
    url: string,
    opts?: { filename?: string; alt?: string; folder?: string },
  ) =>
    apiClient.post<UploadResult>('/upload/from-url', {
      url,
      filename: opts?.filename,
      alt: opts?.alt,
      folder: opts?.folder,
    }),
}

export { appUrl as mediaUrl } from '@/lib/utils'
