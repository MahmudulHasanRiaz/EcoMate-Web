import { describe, it, expect } from 'vitest'
import { render } from 'vitest-browser-react'
import { Tabs, TabsList, TabsTrigger } from './tabs'
import { Table, TableBody, TableCell, TableRow } from './table'

describe('mobile primitives', () => {
  it('tab list starts at the left so overflow tabs stay reachable', async () => {
    const screen = await render(
      <Tabs defaultValue='a'>
        <TabsList className='max-w-full overflow-x-auto'>
          <TabsTrigger value='a'>Channel</TabsTrigger>
          <TabsTrigger value='b'>Payment Methods</TabsTrigger>
        </TabsList>
      </Tabs>,
    )
    const list = screen.getByRole('tablist').element()
    expect(list.className).toContain('justify-start')
    expect(list.className).not.toContain('justify-center')
  })

  it('table last column is sticky only from sm up, never for colSpan rows', async () => {
    const screen = await render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>Order</TableCell>
            <TableCell>Amount</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    const table = screen.getByRole('table').element()
    expect(table.className).toContain('sm:sticky')
    expect(table.className).toContain(':not([colspan])')
    expect(table.className).not.toMatch(/(^|\s)\[&_td:last-child\]:sticky/)
  })
})
