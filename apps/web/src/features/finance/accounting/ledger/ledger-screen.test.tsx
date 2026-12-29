import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AccountLedger, BooksRow, Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { booksListQuery } from '../books/books-queries'
import { VICTORIA } from '../chart/chart.fixture'
import { status } from '../journals/journals.fixture'
import { ledger, line, option, WEMA_ID } from './ledger.fixture'
import { ledgerAccountsQuery } from './ledger-accounts'
import { LedgerPage } from './ledger-page'
import { ledgerInput, ledgerQuery } from './ledger-queries'
import { type LedgerSearch, ledgerPeriod } from './ledger-search'

// The account ledger on screen (Finance slice 4, J-FIN-13): the running balance across pages,
// the year roll, foreign money, the books notices and who may export.

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => vi.fn() }),
  Link: ({
    to,
    params: _,
    search: __,
    preload: ___,
    ...rest
  }: {
    to: string
    params?: unknown
    search?: unknown
    preload?: string
    children: ReactNode
  }) => <a href={to} {...rest} />,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))

holdNetwork()

const features = [
  { key: 'finance' as const, earlyAccess: false },
  { key: 'finance.ledger' as const, earlyAccess: true },
]
const finance = testMe('finance', { features })
const SEARCH: LedgerSearch = { account: WEMA_ID, from: '2026-12-01', to: '2026-12-25' }

const booksRow = (patch: Partial<BooksRow>): BooksRow => ({
  entityId: VICTORIA,
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'not_started',
  ledgerStartOn: null,
  suggestedStartOn: '2026-11-30',
  firstReceiptOn: null,
  firstReceiptNumber: null,
  whtSmallCompany: false,
  vatOnCosts: 'add_to_cost',
  startedAt: null,
  lockedThrough: null,
  catchUp: null,
  version: 1,
  ...patch,
})

type Seed = {
  data?: AccountLedger
  search?: LedgerSearch
  me?: Me
  companies?: BooksRow[]
}

/** The page with its address held in state, so a test can turn a page as the pager would. */
function Harness({ first, next }: { first: LedgerSearch; next?: LedgerSearch }) {
  const [search, setSearch] = useState(first)
  return (
    <>
      {next && (
        <button type="button" onClick={() => setSearch(next)}>
          turn
        </button>
      )}
      <LedgerPage entityId={VICTORIA} search={search} />
    </>
  )
}

function open({ data, search = SEARCH, me = finance, companies }: Seed, next?: LedgerSearch) {
  return renderWithMe(<Harness first={search} next={next} />, me, undefined, (qc) => {
    qc.setQueryData(ledgerAccountsQuery(VICTORIA).queryKey, [option()])
    if (companies) {
      qc.setQueryData(booksListQuery().queryKey, {
        items: companies,
        page: 1,
        pageSize: 25,
        total: companies.length,
        setUpNow: false,
      })
    }
    if (data) {
      const input = ledgerInput(VICTORIA, WEMA_ID, ledgerPeriod(search), search.page ?? 1)
      qc.setQueryData(ledgerQuery(input).queryKey, data)
    }
  })
}

const money = (ngn: string) => ({ ngn, currency: null })

describe('the account ledger on screen', () => {
  it('says the books have not started before an account is picked, with a way to start', () => {
    open({ search: {}, companies: [booksRow({})] })
    expect(screen.getByText(/books haven't started in Vento Real Estate/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Start the books' })).toBeVisible()
  })

  it('never shows page 1’s lines under a brought-forward while page 2 is on its way', async () => {
    const page1 = ledger([line(1), line(2)], { total: 60 })
    open({ data: page1 }, { ...SEARCH, page: 2 })
    await userEvent.click(screen.getByRole('button', { name: 'turn' }))
    // Page 1's first line started from the opening: calling that "brought forward" on page 2
    // shows a figure that isn't the balance page 1 ended on.
    expect(screen.queryByText('Balance brought forward ₦150,000.00 Dr')).toBeNull()
  })

  it('marks the year roll between two lines and explains the figures', () => {
    const account = { ...ledger().account, code: '4000', name: 'Sales', class: 'income' as const }
    const data = ledger(
      [
        line(1, {
          entryDate: '2026-12-31',
          debit: '0.00',
          credit: '500.00',
          balance: money('-1500.00'),
        }),
        line(2, {
          entryDate: '2027-01-02',
          debit: '0.00',
          credit: '200.00',
          balance: money('-200.00'),
        }),
      ],
      { account, from: '2026-12-01', to: '2027-01-31', opening: money('-1000.00') },
    )
    const search = { ...SEARCH, from: '2026-12-01', to: '2027-01-31' }
    open({ data, search })
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent(
      '1 Jan 2027 · A new financial year: the balance starts again at zero.',
    )
    expect(rows[2]).toHaveTextContent('₦200.00 Cr')
    expect(screen.getByRole('region', { name: 'Period figures' })).toHaveTextContent(
      'A new financial year starts on 1 Jan 2027.',
    )
  })

  it('shows a foreign account’s own money beside the naira, in the figures and each line', () => {
    const gbp = (ngn: string, amount: string) => ({
      ngn,
      currency: { code: 'GBP' as const, amount },
    })
    open({
      data: ledger(
        [
          line(1, {
            debit: '24696000.00',
            currency: 'GBP',
            currencyAmount: '12600.00',
            fx: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-13' },
            balance: gbp('24696000.00', '12600.00'),
          }),
        ],
        {
          opening: gbp('0.00', '0.00'),
          closing: gbp('24696000.00', '12600.00'),
          debits: '24696000.00',
        },
      ),
    })
    const figures = screen.getByRole('region', { name: 'Period figures' })
    expect(figures).toHaveTextContent('Closing at 25 Dec 2026₦24,696,000.00 Dr£12,600.00 Dr')
    const row = within(screen.getByRole('table')).getAllByRole('row')[1]
    expect(row).toHaveTextContent('£12,600.00 at ₦1,960.00')
    expect(row).toHaveTextContent('₦24,696,000.00 Dr£12,600.00 Dr')
  })

  it('turns Next and Latest off on the last page', () => {
    open({
      data: ledger([line(51)], { page: 2, total: 51 }),
      search: { ...SEARCH, page: 2 },
    })
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Latest' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled()
    expect(screen.getByText('51–51 of 51')).toBeVisible()
  })

  it('offers no Export without Accounting export', () => {
    const reader = testMe('finance', { features })
    const member = reader.member
    if (!member) throw new Error('A finance member is expected')
    reader.member = { ...member, permissions: { ...member.permissions, accounting: ['view'] } }
    open({ data: ledger(), me: reader })
    expect(screen.getByRole('table')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })

  it('keeps the lines and warns when posting has stopped', () => {
    open({
      data: ledger(undefined, {
        books: status({
          state: 'stopped',
          catchUp: {
            total: 214,
            done: 120,
            through: null,
            finished: false,
            stopped: { label: 'receipt RCT-0057', message: 'x', at: '2026-12-24T10:00:00Z' },
          },
        }),
      }),
    })
    expect(screen.getByText(/^Posting stopped at receipt RCT-0057/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Books settings' })).toBeVisible()
    expect(screen.getByRole('table')).toBeVisible()
  })

  it('takes only the notice once the books turn out to be waiting for approval', async () => {
    open({ data: ledger([], { total: 0, books: status({ state: 'sent', catchUp: null }) }) })
    await waitFor(() => expect(screen.getByText(/waiting for approval/)).toBeVisible())
    expect(screen.queryByRole('region', { name: 'Period figures' })).toBeNull()
  })

  it('does not close the period picker on a From with no To, as if it had applied', async () => {
    open({ data: ledger() })
    await userEvent.click(screen.getByRole('button', { name: /^Period: / }))
    const dialog = screen.getByRole('dialog', { name: 'Period' })
    await userEvent.clear(within(dialog).getByLabelText('To'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply dates' }))
    // The ledger needs both days: closing with nothing changed and nothing said loses the input.
    expect(screen.queryByRole('dialog', { name: 'Period' })).toBeVisible()
  })
})
