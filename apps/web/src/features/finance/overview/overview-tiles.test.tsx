import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FinanceOverview, OverdueTotals } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { OverviewPage } from './overview-page'

type LinkProps = {
  to: string
  params?: Record<string, string | undefined>
  search?: (prev: Record<string, unknown>) => Record<string, unknown>
  children: ReactNode
  className?: string
}

// The link's address as the router would build it, so the test reads where each tile goes.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params = {}, search, children, className }: LinkProps) => {
    const path = to.replace(/\{-\$(\w+)\}/, (_m, key: string) => params[key] ?? '')
    const query = new URLSearchParams(
      Object.entries(search?.({}) ?? {}).flatMap(([k, v]) =>
        v === undefined ? [] : [[k, String(v)]],
      ),
    )
    return (
      <a href={`${path.replace(/\/$/, '')}${query.size ? `?${query}` : ''}`} className={className}>
        {children}
      </a>
    )
  },
  useSearch: () => undefined,
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
const entity = vi.hoisted(() => ({ name: null as string | null }))
vi.mock('@/features/entity/use-current-entity', () => ({
  useCurrentEntity: () => ({
    entity: entity.name ? { id: 'e', name: entity.name } : null,
    locked: false,
    status: 'success',
  }),
}))
const read = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('./overview-queries', () => ({
  overviewQuery: () => ({ queryKey: ['overview'], queryFn: read.fn, retry: false }),
}))

holdNetwork()
beforeEach(() => {
  read.fn.mockReset()
  entity.name = null
})

const totals: OverdueTotals = {
  amountNgnApprox: '12600000.00',
  approximate: false,
  buyers: 1,
  sales: 1,
  byCurrency: [{ currency: 'NGN', amount: '12600000.00', sales: 1 }],
}

const month = (amountNgn: string, count: number) => ({
  amountNgn,
  count,
  heldNgn: '0.00',
  byCurrency: count ? [{ currency: 'NGN' as const, amount: amountNgn, count }] : [],
})

const collected = {
  thisMonth: month('57350000.00', 3),
  lastMonth: month('2479167.00', 1),
  byEntity: [
    { entityId: 'a', name: 'Victoria Gardens Dev. Ltd', amountNgn: '29750000.00', count: 1 },
    { entityId: 'b', name: 'Lekki Pearl Estates Ltd', amountNgn: '27600000.00', count: 2 },
  ],
}

const overview = (patch: Partial<FinanceOverview> = {}): FinanceOverview => ({
  asOf: '2026-12-23',
  collected,
  owed: {
    amountNgnApprox: '12600000.00',
    approximate: false,
    byCurrency: totals.byCurrency,
    overdue: totals,
    dueSoon: { ...totals, amountNgnApprox: '0.00', buyers: 0, sales: 0, byCurrency: [] },
    buyersLate: 1,
    oldestBucket: '61-90',
    byEntity: [],
  },
  ...patch,
})

describe('Finance overview', () => {
  it('shows the tiles once loaded, each opening the page behind it', async () => {
    read.fn.mockResolvedValue(overview())
    renderWithMe(<OverviewPage />, testMe('finance'))
    const collected = await screen.findByRole('link', { name: 'Collected this month' })
    expect(collected).toHaveAttribute('href', '/finance/receipts?from=2026-12-01&to=2026-12-23')
    expect(screen.getByText('₦57,350,000.00')).toBeInTheDocument()
    expect(screen.getByText('3 receipts · last month ₦2.48m')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Owed to you' })).toHaveAttribute(
      'href',
      '/finance/buyers-who-owe',
    )
    expect(screen.getByText('1 buyer late · oldest 61–90 days')).toBeVisible()
    // All companies is the switcher's to say, not the header's.
    expect(screen.queryByText('All companies')).toBeNull()
  })

  it('shows Cash at booked rates, opening Bank accounts, and names unstarted and stopped books', async () => {
    read.fn.mockResolvedValue(
      overview({
        cash: {
          amountNgn: '1270000000.00',
          accounts: 4,
          byCurrency: [
            { currency: 'GBP', amount: '168450.00', revaluedOn: null, laterBooked: false },
            { currency: 'NGN', amount: '939838000.00', revaluedOn: null, laterBooked: false },
          ],
          byEntity: [],
          notStarted: [{ entityId: 'p', name: 'Parkview Residences SPV Ltd' }],
          unfinished: [
            {
              entityId: 'a',
              name: 'Victoria Gardens Dev. Ltd',
              state: 'stopped',
              done: 120,
              total: 214,
            },
          ],
        },
      }),
    )
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByRole('link', { name: 'Cash' })).toHaveAttribute(
      'href',
      '/finance/bank-accounts',
    )
    const tile = screen.getByRole('group', { name: 'Cash' })
    expect(within(tile).getByText('₦1,270,000,000.00')).toBeInTheDocument()
    expect(within(tile).getByText('4 accounts')).toBeVisible()
    expect(within(tile).getByText('£168,450.00 at booked rates')).toBeVisible()
    expect(
      within(tile).getByText('Parkview Residences SPV Ltd’s books haven’t started'),
    ).toBeVisible()
    expect(
      within(tile).getByText(
        'Posting stopped for Victoria Gardens Dev. Ltd, so Cash is missing records',
      ),
    ).toBeVisible()
  })

  it('shows You owe, opening Bills to pay, with the overdue ones beneath', async () => {
    read.fn.mockResolvedValue(
      overview({
        youOwe: {
          amountNgn: '47900000.00',
          count: 4,
          dueThisWeek: { amountNgn: '39800000.00', count: 3 },
          overdue: { amountNgn: '8100000.00', count: 1 },
          dueLater: { amountNgn: '3700000.00', count: 2 },
          byEntity: [],
        },
      }),
    )
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByRole('link', { name: 'You owe' })).toHaveAttribute(
      'href',
      '/finance/bills',
    )
    const tile = screen.getByRole('group', { name: 'You owe' })
    expect(within(tile).getByText('₦47,900,000.00')).toBeInTheDocument()
    expect(within(tile).getByText('3 bills due this week')).toBeVisible()
    expect(within(tile).getByText('1 bill overdue · ₦8.1m')).toBeVisible()
    expect(within(tile).getByText('₦3.7m more due later')).toBeVisible()
  })

  it('shows Spent this month, opening All bills (part payments too)', async () => {
    read.fn.mockResolvedValue(
      overview({
        spent: {
          amountNgn: '61200000.00',
          lastMonthNgn: '48000000.00',
          count: 14,
          whtNgn: '1200000.00',
          perCompany: [],
        },
      }),
    )
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByRole('link', { name: 'Spent this month' })).toHaveAttribute(
      'href',
      '/finance/bills?chip=all',
    )
    const tile = screen.getByRole('group', { name: 'Spent this month' })
    expect(within(tile).getByText('₦61,200,000.00')).toBeInTheDocument()
    expect(within(tile).getByText('14 payments · last month ₦48m')).toBeVisible()
    expect(within(tile).getByText('₦1.2m WHT kept back')).toBeVisible()
  })

  it('draws only the tiles that arrive', async () => {
    read.fn.mockResolvedValue(overview({ owed: undefined }))
    renderWithMe(<OverviewPage />, testMe('finance'))
    await screen.findByRole('link', { name: 'Collected this month' })
    expect(screen.queryByRole('link', { name: 'Owed to you' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Cash' })).toBeNull()
  })

  it('lists each company under All companies, and folds them away on request', async () => {
    read.fn.mockResolvedValue(overview())
    renderWithMe(<OverviewPage />, testMe('finance'))
    const toggle = await screen.findByRole('button', { name: 'By company' })
    const list = screen.getByRole('list')
    expect(within(list).getByText('Victoria Gardens Dev. Ltd')).toBeVisible()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('leaves out By company with one company picked', async () => {
    entity.name = 'Victoria Gardens Dev. Ltd'
    read.fn.mockResolvedValue(overview({ collected: { ...collected, byEntity: [] } }))
    renderWithMe(<OverviewPage />, testMe('finance'))
    await screen.findByRole('link', { name: 'Collected this month' })
    expect(screen.queryByRole('button', { name: 'By company' })).toBeNull()
    expect(screen.getByText('Victoria Gardens Dev. Ltd')).toBeVisible()
  })

  it('offers Record receipt when nothing is in yet, only to Finance create', async () => {
    const empty = overview({
      collected: { thisMonth: month('0.00', 0), lastMonth: month('2479167.00', 1), byEntity: [] },
    })
    read.fn.mockResolvedValue(empty)
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByText('No money in yet this month.')).toBeVisible()
    expect(screen.getAllByRole('link', { name: 'Record receipt' })).toHaveLength(2)
  })

  it('hides Record receipt from a viewer', async () => {
    read.fn.mockResolvedValue(
      overview({
        collected: { thisMonth: month('0.00', 0), lastMonth: month('0.00', 0), byEntity: [] },
      }),
    )
    renderWithMe(<OverviewPage />, testMe('viewer'))
    expect(await screen.findByText('No money in yet this month.')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Record receipt' })).toBeNull()
  })

  it('says it couldn’t load, and tries again', async () => {
    read.fn.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(overview())
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the overview.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'Owed to you' })).toBeVisible()
  })

  it('shows Taxes due next, opening Taxes on the month due, overdue in an alert', async () => {
    read.fn.mockResolvedValue(
      overview({
        taxesDue: {
          next: {
            entityId: 'a',
            month: '2026-11',
            authority: 'nrs',
            state: null,
            authorityLabel: 'NRS',
            amountNgn: '300000.00',
            dueOn: '2026-12-21',
            overdue: true,
          },
          overdueNgn: '300000.00',
          overdueCount: 1,
          moreNgn: '892000.00',
          lastRemittedOn: null,
          perCompany: [],
        },
      }),
    )
    renderWithMe(<OverviewPage />, testMe('finance'))
    expect(await screen.findByRole('link', { name: 'Taxes due next' })).toHaveAttribute(
      'href',
      '/finance/taxes?month=2026-11',
    )
    expect(screen.getByText('WHT to NRS overdue since 21 Dec 2026')).toBeVisible()
    expect(screen.getByText('₦892,000 more due later')).toBeVisible()
  })
})
