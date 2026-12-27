import { screen } from '@testing-library/react'
import type { Between } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { BetweenNotes } from './between-notes'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
const me = testMe('finance', {
  features: [
    { key: 'finance.ledger', earlyAccess: true },
    { key: 'finance.intercompany', earlyAccess: true },
  ],
})
const show = (d: Between) => renderWithMe(<BetweenNotes data={d} />, me)

const data = (over: Partial<Between> = {}): Between => ({
  asAt: '2026-12-26',
  pairs: [],
  untagged: [],
  hiddenPairs: 0,
  notStarted: [],
  ...over,
})

describe('BetweenNotes', () => {
  it('lists an untagged balance to check by hand, worded by where it came from', () => {
    show(
      data({
        untagged: [
          {
            entityId: 'p',
            name: 'Parkview Homes Ltd',
            accountName: 'Due from related companies',
            amount: '12000000.00',
            source: 'opening_balance',
          },
        ],
      }),
    )
    expect(screen.getByRole('heading', { name: 'Not counted in any pair' })).toBeVisible()
    expect(screen.getByText(/by hand\.$/)).toBeVisible()
    const row = screen.getByRole('listitem')
    expect(row).toHaveTextContent('Due from related companies · Parkview Homes Ltd')
    expect(row).toHaveTextContent('Came in with the opening balances')
    expect(row).toHaveTextContent('₦12,000,000.00')
  })

  it('names unstarted companies and counts pairs outside the viewer’s access', () => {
    show(
      data({
        hiddenPairs: 2,
        notStarted: [{ entityId: 'l', name: 'Lekki Pearl Estates Ltd' }],
      }),
    )
    expect(screen.getByText("Lekki Pearl Estates Ltd's books haven't started.")).toBeVisible()
    expect(screen.getByText('2 pairs involve a company outside your access.')).toBeVisible()
    // Finance has Accounting edit: the books can be started from here.
    expect(screen.getByRole('link', { name: 'Start the books' })).toBeVisible()
  })

  it('says nothing when nothing is left out', () => {
    const { container } = show(data())
    expect(container).toBeEmptyDOMElement()
  })
})
