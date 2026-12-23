import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChangesTable } from './changes-table'

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }))

const reschedule = [
  { field: 'Buyer', before: null, after: 'Tunde Bakare' },
  { field: 'Monthly', before: '₦4,200,000.00', after: '₦2,450,000.00' },
]

describe('ChangesTable', () => {
  it('keeps Field · Before · After as a table from 768 px', () => {
    render(<ChangesTable changes={reschedule} />)
    const table = screen.getByRole('table', { name: 'What changes' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Field', 'Before', 'After'])
    expect(within(table).getByText('₦4,200,000.00').tagName).toBe('DEL')
  })

  it('stacks each row below 768 px, leaving out a Before that is empty', () => {
    render(<ChangesTable changes={reschedule} />)
    const table = screen.getByRole('table', { name: 'What changes' })
    expect(table).toHaveClass('max-md:block')
    const [buyer, monthly] = within(table).getAllByRole('row').slice(1)
    expect(buyer).toHaveClass('max-md:flex-col')
    const [buyerBefore] = within(buyer as HTMLElement).getAllByRole('cell')
    const [monthlyBefore] = within(monthly as HTMLElement).getAllByRole('cell')
    expect(buyerBefore).toHaveClass('max-md:hidden')
    expect(monthlyBefore).not.toHaveClass('max-md:hidden')
  })

  it('still draws no Before column when every row lacks one', () => {
    render(<ChangesTable changes={[{ field: 'Buyer', before: null, after: 'Tunde Bakare' }]} />)
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Field',
      'After',
    ])
  })
})
