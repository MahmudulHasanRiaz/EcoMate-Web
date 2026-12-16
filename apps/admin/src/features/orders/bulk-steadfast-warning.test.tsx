import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { BulkSteadfastDefaultWarning } from './bulk-steadfast-warning'

// Multiple Courier Accounts: bulk books per channel-assigned account —
// warn visibly only when steadfast is picked AND >1 sets exist.
describe('BulkSteadfastDefaultWarning', () => {
  it('shows the warning for steadfast with multiple sets', async () => {
    const ui = await render(
      <BulkSteadfastDefaultWarning courier='steadfast' setCount={2} />,
    )
    await expect
      .element(ui.getByText('Bulk books each order with its channel-assigned Steadfast account (default if unassigned)'))
      .toBeInTheDocument()
  })

  it('hides the warning for a single set (zero friction)', async () => {
    await render(
      <BulkSteadfastDefaultWarning courier='steadfast' setCount={1} />,
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(document.body.textContent || '').not.toMatch(/Bulk books with/)
  })

  it('hides the warning for other couriers', async () => {
    await render(<BulkSteadfastDefaultWarning courier='pathao' setCount={3} />)
    await new Promise((r) => setTimeout(r, 100))
    expect(document.body.textContent || '').not.toMatch(/Bulk books with/)
  })
})
