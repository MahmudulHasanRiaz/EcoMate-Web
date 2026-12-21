import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { Header } from './header'

vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: () => <button type='button'>menu</button>,
}))
vi.mock('./nav-user', () => ({ NavUser: () => <div>account</div> }))
vi.mock('@/lib/api-client', () => ({
  apiClient: { get: () => Promise.resolve({ data: {} }) },
}))

describe('Header page title (Boss 2026-12-21)', () => {
  it('hides the page-name h1 below md (sr-only), truncates on desktop', async () => {
    const screen = await render(
      <Header fixed>
        <div className='flex items-center gap-2'>
          <h1 className='text-lg font-semibold'>Sales Channels</h1>
        </div>
      </Header>,
    )
    const wrapper = screen.container.querySelector('[data-header-children]')
    expect(wrapper).not.toBeNull()
    // Central rule: every page-supplied h1 is sr-only below md (no
    // overlap with the centre logo, heading kept for screen readers)
    // and truncates on desktop instead of pushing the right cluster.
    expect(wrapper!.className).toContain('[&_h1]:max-md:sr-only')
    expect(wrapper!.className).toContain('[&_h1]:truncate')
    expect(wrapper!.className).toContain('min-w-0')
    // Centre logo yields below md when the header carries a local
    // search input, so toolbars never run under it either.
    const logo = screen.container.querySelector('[data-header-mobile-logo]')
    expect(logo!.className).toContain('max-md:group-has-[input]:hidden')
  })
})
