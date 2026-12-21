import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { PersonAvatar, personInitials } from './person-avatar'

describe('personInitials', () => {
  it('uses first letters of the first two name words', () => {
    expect(personInitials('Super Admin')).toBe('SA')
    expect(personInitials('Riaz')).toBe('R')
  })

  it('falls back to the email initial, then ?', () => {
    expect(personInitials(null, 'riaz@ecomate.app')).toBe('R')
    expect(personInitials()).toBe('?')
  })
})

describe('PersonAvatar', () => {
  it('manual image wins and renders with 4px radius', async () => {
    const screen = await render(
      <PersonAvatar
        name='Super Admin'
        email='boss@ecomate.app'
        image='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
        className='h-10 w-10'
      />,
    )
    await vi.waitFor(() => {
      const img = screen.container.querySelector('img')
      expect(img?.getAttribute('src')).toContain('data:image/gif')
    })
    const root = screen.container.querySelector('[data-slot="avatar"]')
    expect(root?.className).toContain('rounded-md')
  })

  it('without image or email shows initials', async () => {
    const screen = await render(<PersonAvatar name='Super Admin' />)
    await expect.element(screen.getByText('SA')).toBeVisible()
  })
})
