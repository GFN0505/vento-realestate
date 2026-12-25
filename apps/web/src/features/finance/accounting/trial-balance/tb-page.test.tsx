import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TrialBalance } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { VICTORIA } from '../chart/chart.fixture'
import { status } from '../journals/journals.fixture'
import { option } from '../ledger/ledger.fixture'
import { ledgerAccountsQuery } from '../ledger/ledger-accounts'
import { EQUITY, RETAINED, tb, WEMA } from './tb.fixture'
import { TbPage } from './tb-page'
import { tbQuery } from './tb-queries'
import { type TbSearch, tbInput } from './tb-search'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useNavigate: () => navigate }),
  Link: ({
    to,
    search,
    preload: _,
    ...rest
  }: {
    to: string
    search?: unknown
    preload?: string
    children: ReactNode
  }) => <a href={to} data-search={JSON.stringify(search)} {...rest} />,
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
const SEARCH: TbSearch = { asAt: '2026-12-25' }

function open(data: TrialBalance, search: TbSearch = SEARCH) {
  return renderWithMe(<TbPage entityId={VICTORIA} search={search} />, me, undefined, (qc) => {
    qc.setQueryData(tbQuery(tbInput(VICTORIA, search)).queryKey, data)
    qc.setQueryData(ledgerAccountsQuery(VICTORIA).queryKey, [
      option({
        id: EQUITY,
        code: '3200',
        name: 'Opening balance equity',
        class: 'equity',
        bankAccount: null,
        roles: ['opening_balance_equity'],
      }),
      option({
        id: RETAINED,
        code: '3100',
        name: 'Retained earnings',
        class: 'equity',
        bankAccount: null,
        roles: ['retained_earnings'],
      }),
    ])
  })
}

describe('Trial balance', () => {
  it('names the company and day, and where the opening stands', () => {
    open(tb())
    expect(screen.getByText('Victoria Gardens Dev. Ltd · as at 25 Dec 2026')).toBeVisible()
    expect(screen.getByText("Opening at 1 Dec 2026, the books' first day")).toBeVisible()
    expect(
      screen.getByText("December 2026 isn't locked yet. Figures can still change."),
    ).toBeVisible()
  })

  it('groups accounts by class, with each row opening its ledger for these days', () => {
    open(tb())
    const table = screen.getByRole('table', { name: 'Trial balance of Victoria Gardens Dev. Ltd' })
    // One row group per class, headed by the class.
    expect(within(table).getByRole('rowheader', { name: 'Assets' })).toBeInTheDocument()
    expect(within(table).getByRole('rowheader', { name: 'Equity' })).toBeInTheDocument()
    const wema = within(table).getByRole('link', { name: '1100-01 Wema Bank ··6789' })
    expect(JSON.parse(wema.dataset.search ?? '{}')).toEqual({
      entity: VICTORIA,
      account: WEMA,
      from: '2026-12-01',
      to: '2026-12-25',
    })
    expect(within(table).getByRole('row', { name: /1100-01/ })).toHaveTextContent(
      '₦179,750,000.00 Dr',
    )
  })

  it('shows earlier years inside retained earnings and the note on opening balance equity', () => {
    open(tb())
    expect(screen.getByText('Includes ₦1,200,000.00 Cr result of earlier years')).toBeVisible()
    expect(screen.getByText('Opening balance equity should be nil')).toBeVisible()
  })

  it('says debits equal credits at the foot, or the difference', () => {
    const { unmount } = open(tb())
    expect(screen.getByText('Closing debit balances ₦179,750,000.00')).toBeVisible()
    expect(screen.getByText('Closing credit balances ₦179,750,000.00')).toBeVisible()
    expect(screen.getByText('Debits equal credits')).toBeVisible()
    unmount()
    open(
      tb({
        balanced: false,
        totals: { ...tb().totals, closingCr: '179700000.00' },
      }),
    )
    expect(screen.getByText('Debits and credits differ by ₦50,000.00.')).toBeVisible()
  })

  it('switches the period and the empty accounts through the address', async () => {
    open(tb())
    await userEvent.click(screen.getByRole('button', { name: 'This month' }))
    const call = navigate.mock.calls.at(-1)?.[0] as {
      search: (p: object) => object
      replace: boolean
    }
    expect(call.replace).toBe(true)
    expect(call.search({ entity: VICTORIA })).toMatchObject({ period: 'month' })
    await userEvent.click(screen.getByRole('switch', { name: 'Show accounts with no balance' }))
    const next = navigate.mock.calls.at(-1)?.[0] as { search: (p: object) => object }
    expect(next.search({ entity: VICTORIA })).toMatchObject({ show: 'all' })
  })

  it('shows only the notice before the books start', () => {
    open(
      tb({
        items: [],
        total: 0,
        books: status({ state: 'not_started', ledgerStartOn: null, catchUp: null }),
      }),
    )
    expect(screen.getByText(/books haven't started in Vento Real Estate/)).toBeVisible()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })
})
