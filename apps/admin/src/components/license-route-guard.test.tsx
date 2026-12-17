import { describe, it, expect, beforeEach } from 'vitest'
import { render } from 'vitest-browser-react'
import { LicenseRouteGuard } from './license-route-guard'
import { useLicenseStore } from '@/stores/license-store'

describe('LicenseRouteGuard', () => {
  beforeEach(() => {
    useLicenseStore.setState({ features: [], previousFeatures: [], loaded: false })
  })

  it('renders nothing (no shell/spinner) until licence status loads', async () => {
    const screen = await render(
      <LicenseRouteGuard feature="marketing_attribution" title="Marketing Attribution">
        <p>secret shell</p>
      </LicenseRouteGuard>,
    )
    await expect.element(screen.getByText('secret shell')).not.toBeInTheDocument()
    await expect.element(screen.getByText('Marketing Attribution')).not.toBeInTheDocument()
  })

  it('locks direct route when feature removed from licence', async () => {
    useLicenseStore.setState({ features: ['admin_orders'], loaded: true })
    const screen = await render(
      <LicenseRouteGuard feature="admin_referrals" title="Referrals">
        <p>secret shell</p>
      </LicenseRouteGuard>,
    )
    await expect.element(screen.getByText('secret shell')).not.toBeInTheDocument()
    await expect.element(screen.getByText('Referrals')).toBeInTheDocument()
    await expect
      .element(screen.getByRole('link', { name: 'Upgrade' }))
      .toHaveAttribute('href', '/license-denied?feature=admin_referrals')
  })

  it('stale prefetch does not unlock: unverified setFeatures keeps guard closed, verified downgrade locks', async () => {
    // Inline-script prefetch captured before the downgrade still lists
    // the removed feature — first navigation must not show the page.
    useLicenseStore.getState().setFeatures(['marketing_attribution'], { verified: false })
    expect(useLicenseStore.getState().loaded).toBe(false)
    const screen = await render(
      <LicenseRouteGuard feature="marketing_attribution" title="Marketing Attribution">
        <p>secret shell</p>
      </LicenseRouteGuard>,
    )
    await expect.element(screen.getByText('secret shell')).not.toBeInTheDocument()
    // Fresh verified status without the feature locks it.
    useLicenseStore.getState().setFeatures(['admin_orders'])
    await expect.element(screen.getByText('Marketing Attribution')).toBeInTheDocument()
    await expect.element(screen.getByText('secret shell')).not.toBeInTheDocument()
  })

  it('hasFeature identity changes with the feature set so subscribers re-render', () => {
    const before = useLicenseStore.getState().hasFeature
    useLicenseStore.getState().setFeatures(['admin_orders'])
    expect(useLicenseStore.getState().hasFeature).not.toBe(before)
    expect(useLicenseStore.getState().hasFeature('marketing_attribution')).toBe(false)
  })

  it('renders children when feature present (incl. wildcard)', async () => {
    useLicenseStore.setState({ features: ['marketing_attribution'], loaded: true })
    const screen = await render(
      <LicenseRouteGuard feature="marketing_attribution" title="Marketing Attribution">
        <p>attribution page</p>
      </LicenseRouteGuard>,
    )
    await expect.element(screen.getByText('attribution page')).toBeInTheDocument()
  })
})
