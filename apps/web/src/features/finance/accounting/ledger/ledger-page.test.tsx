import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AccountLedger } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { VICTORIA } from '../chart/chart.fixture'
import { ledger, line, option, WEMA_ID } from './ledger.fixture'
import { ledgerAccountsQuery } from './ledger-accounts'
import { LedgerPage } from './ledger-page'
import { ledgerInput, ledgerQuery } from './ledger-queries'
import { type LedgerSearch, ledgerPeriod } from './ledger-search'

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

const features = [
  { key: 'finance' as const, earlyAccess: false },
  { key: 'finance.ledger' as const, earlyAccess: true },
]
const finance = testMe('finance', { features })
const SEARCH: LedgerSearch = { account: WEMA_ID, from: '2026-12-01', to: '2026-12-25' }

function open(data: AccountLedger | undefined, search: LedgerSearch = SEARCH, me = finance) {
  return renderWithMe(<LedgerPage entityId={VICTORIA} search={search} />, me, undefined, (qc) => {
    qc.setQueryData(ledgerAccountsQuery(VICTORIA).queryKey, [option()])
    if (data) {
      const input = ledgerInput(VICTORIA, WEMA_ID, ledgerPeriod(search), search.page ?? 1)
      qc.setQueryData(ledgerQuery(input).queryKey, data)
    }
  })
}

const lastPatch = () => {
  const call = navigate.mock.calls.at(-1)?.[0] as { search: (p: object) => object }
  return call.search({ entity: VICTORIA, ...SEARCH })
}

describe('Account ledger', () => {
  it('asks for an account first, with the picker focused', async () => {
    open(undefined, {})
    expect(screen.getByText('Pick an account to see its lines.')).toBeVisible()
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Account' })).toHaveFocus())
  })

  it('shows the period figures and each line with its balance, oldest first', () => {
    open(ledger())
    const figures = screen.getByRole('region', { name: 'Period figures' })
    expect(figures).toHaveTextContent('Opening at 1 Dec 2026₦150,000.00 Dr')
    expect(figures).toHaveTextContent('Closing at 25 Dec 2026₦152,000.00 Dr')
    const table = screen.getByRole('table', { name: 'Lines on 1100-01 Wema Bank ··6789' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent('JE-0201')
    expect(rows[0]).toHaveTextContent('₦151,000.00 Dr')
    expect(rows[1]).toHaveTextContent('₦152,000.00 Dr')
    expect(rows[0]).toHaveTextContent('SUB-0142 · Adaeze Okonkwo · Lekki Pearl')
  })

  it('heads a later page with the balance brought forward, and Latest jumps to the last', async () => {
    const search = { ...SEARCH, page: 2 }
    const broughtForward = {
      balance: { ngn: '200000.00', currency: null },
      entryDate: '2026-12-20',
    }
    open(ledger([line(51), line(52)], { page: 2, total: 160, broughtForward }), search)
    expect(screen.getByText('Balance brought forward ₦200,000.00 Dr')).toBeVisible()
    expect(screen.getByText('51–100 of 160')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Latest' }))
    expect(lastPatch()).toMatchObject({ page: 4 })
  })

  it('says when the period has no lines, keeping the opening and closing', () => {
    open(ledger([], { total: 0, debits: '0.00', closing: { ngn: '150000.00', currency: null } }))
    expect(
      screen.getByText('No entries on 1100-01 Wema Bank ··6789 from 1 to 25 Dec 2026.'),
    ).toBeVisible()
    expect(screen.getByRole('region', { name: 'Period figures' })).toHaveTextContent(
      '₦150,000.00 Dr',
    )
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })

  it('marks an account switched off in the company, and still lists it', () => {
    open(ledger(undefined, { account: { ...ledger().account, on: false } }))
    expect(screen.getByText('Off in this company')).toBeVisible()
    expect(screen.getByRole('table')).toBeVisible()
  })

  it('offers Export CSV with Accounting export only', () => {
    open(ledger())
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('swaps a bank account from Bank accounts for its own ledger account', async () => {
    open(undefined, { bank: option().bankAccount?.id })
    await waitFor(() => expect(lastPatch()).toMatchObject({ account: WEMA_ID, bank: undefined }))
  })
})
