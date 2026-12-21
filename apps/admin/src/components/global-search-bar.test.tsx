import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { GlobalSearchBar } from './global-search-bar'

const mocks = vi.hoisted(() => ({ openSearch: vi.fn() }))

vi.mock('@/context/search-provider', () => ({
  useSearch: () => ({ openSearch: mocks.openSearch, open: false }),
}))

vi.mock('@/stores/license-store', () => ({
  useLicenseStore: (selector: (s: unknown) => unknown) =>
    selector({ loaded: true, hasFeature: () => true }),
}))

describe('GlobalSearchBar (Boss option A)', () => {
  it('is an icon-only h-9 button on mobile, full input on md+', async () => {
    const screen = await render(<GlobalSearchBar className='me-auto' />)
    const button = screen.getByRole('button', {
      name: 'Search orders, products, customers',
    })
    const el = button.element()
    // Mobile: 36px square, label hidden; md+: wide input with label.
    expect(el.className).toContain('h-9')
    expect(el.className).toContain('w-9')
    expect(el.className).toContain('md:w-48')
    const label = el.querySelector('span')
    expect(label?.className).toContain('hidden')
    expect(label?.className).toContain('md:inline')
  })

  it('opens the search overlay on tap', async () => {
    const screen = await render(<GlobalSearchBar />)
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Search orders, products, customers',
      }),
    )
    expect(mocks.openSearch).toHaveBeenCalled()
  })
})
