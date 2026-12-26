import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { JournalList } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { VICTORIA } from '../chart/chart.fixture'
import { list, RECEIPT_ID, row } from './journals.fixture'
import { JournalsPage } from './journals-page'
import { journalsListInput, journalsListQuery } from './journals-queries'
import type { JournalsSearch } from './journals-search'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => navigate }),
  Link: ({
    to,
    params,
    search: _,
    preload: __,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    search?: unknown
    preload?: string
    children: ReactNode
  }) => {
    const id = params && Object.values(params)[0]
    return <a href={id ? `${to.replace(/\/\{-\$\w+\}|\/\$\w+/, '')}/${id}` : to} {...rest} />
  },
}))

vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()
beforeEach(() => navigate.mockReset())

const me = testMe('finance', {
  features: [
    { key: 'finance', earlyAccess: false },
    { key: 'finance.ledger', earlyAccess: true },
  ],
})

function open(data: JournalList, search: JournalsSearch = {}) {
  return renderWithMe(<JournalsPage entityId={VICTORIA} search={search} />, me, undefined, (qc) =>
    qc.setQueryData(journalsListQuery(journalsListInput(VICTORIA, search)).queryKey, data),
  )
}

describe('Journals', () => {
  it('lists the company’s entries with their accounts, amount and source', () => {
    open(list())
    expect(
      screen.getByText('Victoria Gardens Dev. Ltd · Numbered in the order posted'),
    ).toBeVisible()
    const table = screen.getByRole('table', { name: 'Journal entries' })
    const entry = within(table).getByRole('row', { name: /JE-0214/ })
    expect(within(entry).getByRole('link', { name: 'JE-0214' })).toHaveAttribute(
      'href',
      `/finance/accounting/journals/${row().id}`,
    )
    expect(entry).toHaveTextContent('Dr Wema Bank ··6789')
    expect(entry).toHaveTextContent('Cr Buyer money held +1')
    expect(entry).toHaveTextContent('₦29,750,000.00')
    expect(within(entry).getAllByRole('link', { name: 'Receipt RCT-0031' })[0]).toHaveAttribute(
      'href',
      `/finance/receipts/${RECEIPT_ID}`,
    )
  })

  it('shows a removed source without a link, and marks reversals', () => {
    open(
      list([
        row({
          source: {
            type: 'opening_position',
            event: 'recorded',
            label: 'Sales register import · removed by import undo',
            target: null,
          },
          reversedBy: { id: row().id, number: 'JE-0230', on: '2027-01-09' },
        }),
      ]),
    )
    expect(screen.queryByRole('link', { name: /removed by import undo/ })).toBeNull()
    expect(screen.getAllByText('Sales register import · removed by import undo')[0]).toBeVisible()
    expect(screen.getByText('Reversed')).toBeVisible()
  })

  it('counts each source chip and filters from page 1', async () => {
    open(list(), { page: 2 })
    const chips = screen.getByRole('group', { name: 'Source' })
    expect(within(chips).getByRole('button', { name: 'All · 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(within(chips).getByRole('button', { name: 'Receipts · 1' }))
    const patch = navigate.mock.calls[0]?.[0] as { search: (p: object) => object; replace: boolean }
    expect(patch.replace).toBe(true)
    expect(patch.search({ entity: VICTORIA, page: 2 })).toEqual({
      entity: VICTORIA,
      page: undefined,
      source: 'receipts',
    })
  })

  it('says no entries match, with Clear filters', async () => {
    open(
      list([], { counts: { all: 0, receipts: 0, refunds: 0, goods: 0, openings: 0, manual: 0 } }),
      {
        source: 'goods',
      },
    )
    expect(screen.getByText('No entries match these filters.')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    const patch = navigate.mock.calls[0]?.[0] as { search: (p: object) => object }
    expect(patch.search({ entity: VICTORIA, source: 'goods', sort: 'posted' })).toEqual({
      entity: VICTORIA,
      sort: 'posted',
    })
  })

  it('says how to search when the text is not a reference', () => {
    open(list([], { notAReference: true }), { q: 'Adaeze' })
    expect(screen.getByText('Search by a JE, RCT, GRN or SUB number, like RCT-0031.')).toBeVisible()
  })

  it('shows the empty books before anything is posted', () => {
    open(list([], { total: 0 }))
    expect(screen.getByText(/^No entries yet\./)).toBeVisible()
  })

  it('shows only the notice when the books have not started', () => {
    open(list([], { books: { ...list().books, state: 'not_started', catchUp: null } }))
    expect(screen.getByText(/books haven't started in Vento Real Estate/)).toBeVisible()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByText(/^No entries yet\./)).toBeNull()
  })

  it('keeps words that are not a reference out of the address, and says how to search', async () => {
    open(list())
    const box = screen.getByRole('searchbox', { name: 'Search journals' })
    expect(box).toHaveAttribute('maxlength', '20')
    await userEvent.type(box, 'Adaeze Okonkwo')
    expect(
      await screen.findByText('Search by a JE, RCT, GRN or SUB number, like RCT-0031.'),
    ).toBeVisible()
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(box).toHaveValue('')
  })

  it('puts a reference in the address', async () => {
    open(list())
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search journals' }), 'rct-31')
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled())
    const patch = navigate.mock.calls[0]?.[0] as { search: (p: object) => object }
    expect(patch.search({ entity: VICTORIA })).toMatchObject({ q: 'rct-31' })
  })

  it('goes back to the first page from a page past the end, replacing the address', () => {
    open(list([], { total: 60, page: 9 }), { page: 9 })
    const patch = navigate.mock.calls[0]?.[0] as {
      search: (p: object) => object
      replace: boolean
    }
    expect(patch.replace).toBe(true)
    expect(patch.search({ entity: VICTORIA, page: 9 })).toEqual({
      entity: VICTORIA,
      page: undefined,
    })
    expect(screen.queryByText(/^No entries/)).toBeNull()
  })
})
