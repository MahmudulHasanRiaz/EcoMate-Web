import { clearCookies } from '@/test-utils/cookies'
import { beforeEach, describe, expect, it, vi } from 'vitest'

async function importAuthStore() {
  const { useAuthStore } = await import('./auth-store')
  return useAuthStore
}

const sampleUser = {
  id: '1',
  email: 'user@example.com',
  role: 'admin',
}

/** The sign-in response omits `permissions`; the store normalises it to []. */
const normalisedUser = { ...sampleUser, permissions: [] as string[] }

describe('useAuthStore', () => {
  beforeEach(() => {
    clearCookies()
    localStorage.clear()
    vi.resetModules()
  })

  it('starts unknown with no user and no legacy token state', async () => {
    const useAuthStore = await importAuthStore()

    expect(useAuthStore.getState().auth.user).toBeNull()
    expect(useAuthStore.getState().auth.sessionState).toBe('unknown')
    // Better Auth only: no access-token field or setters exist.
    expect(useAuthStore.getState().auth).not.toHaveProperty('accessToken')
    expect(useAuthStore.getState().auth).not.toHaveProperty('setAccessToken')
    expect(useAuthStore.getState().auth).not.toHaveProperty('resetAccessToken')
  })

  it('updates the signed-in user via setUser', async () => {
    const useAuthStore = await importAuthStore()

    useAuthStore.getState().auth.setUser({ ...sampleUser })

    // The sign-in response carries no permissions; the store fills in an array so
    // consumers never read `undefined`.
    expect(useAuthStore.getState().auth.user).toEqual(normalisedUser)
  })

  it('preserves permissions when they are present', async () => {
    const useAuthStore = await importAuthStore()

    useAuthStore.getState().auth.setUser({
      ...sampleUser,
      permissions: ['manage_hr_settings'],
    })

    expect(useAuthStore.getState().auth.user?.permissions).toEqual([
      'manage_hr_settings',
    ])
  })

  it('caches the user in localStorage so a reload renders it instantly', async () => {
    const useAuthStore = await importAuthStore()
    useAuthStore.getState().auth.setUser({ ...sampleUser })

    expect(localStorage.getItem('eco_mate_user')).toBe(
      JSON.stringify(normalisedUser)
    )

    vi.resetModules()
    const useAuthStoreAfterReload = await importAuthStore()

    expect(useAuthStoreAfterReload.getState().auth.user).toEqual(normalisedUser)
  })

  it('reset clears user, marks anonymous and drops persistence', async () => {
    const useAuthStore = await importAuthStore()
    useAuthStore.getState().auth.setUser({ ...sampleUser })

    useAuthStore.getState().auth.reset()

    expect(useAuthStore.getState().auth.user).toBeNull()
    expect(useAuthStore.getState().auth.sessionState).toBe('anonymous')
    expect(localStorage.getItem('eco_mate_user')).toBeNull()

    vi.resetModules()
    const useAuthStoreAfterReload = await importAuthStore()

    expect(useAuthStoreAfterReload.getState().auth.user).toBeNull()
  })
})
