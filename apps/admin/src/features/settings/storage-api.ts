import { apiClient } from '@/lib/api-client'

export const systemSettingsApi = {
  getAll: () => apiClient.get<Record<string, string>>('/system-settings'),
  getStorefrontConfig: () =>
    apiClient.get<{ canonicalDomain?: string }>('/system-settings/storefront'),
  getStorageConfig: () => apiClient.get<any>('/system-settings/storage'),
  set: (key: string, value: string) => apiClient.post(`/system-settings/${key}`, { value }),
  // Scoped storefront-settings endpoint (feature `storefront`): backend
  // allowlists storefront keys only, unlike getAll/set (admin_settings).
  getStorefrontSettings: () =>
    apiClient.get<Record<string, string>>('/system-settings/storefront-settings'),
  setStorefrontSetting: (key: string, value: string) =>
    apiClient.post(`/system-settings/storefront-settings/${key}`, { value }),
}
