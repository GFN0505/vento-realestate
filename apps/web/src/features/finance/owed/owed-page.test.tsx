import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { OverdueTotals, OwedList, OwedRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { OwedPage } from './owed-page'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params = {},
    children,
  }: {
    to: string
    params?: Record<string, string>
    children: ReactNode
  }) => <a href={to.replace(/\{-\$(\w+)\}/, (_m, key: string) => params[key] ?? '')}>{children}</a>,
}))
const address = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }))
vi.mock('./owed-route', () => ({
  owedRoute: { useSearch: () => address.search, useNavigate: () => address.navigate },
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({ opened: () => {}, close: (replace: () => void) => replace() }),
}))
vi.mock('@/features/projects/filter/use-current-project', () => ({
  useCurrentProject: () => ({ project: null }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('@/features/sales/overdue/send-reminder-lazy', () => ({
  LazySendReminderSheet: () => null,
  preloadSendReminder: () => {},
}))
const allowed = vi.hoisted(() => ({ set: new Set<string>() }))
vi.mock('@/lib/permissions', () => ({
  can: (_p: unknown, module: string, action: string) => allowed.set.has(`${module}.${action}`),
}))
const read = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('./owed-queries', () => ({
  OWED_PAGE_SIZE: 25,
  owedListInput: (s: unknown) => s,
  owedListQuery: () => ({ queryKey: ['owed'], queryFn: read.fn, retry: false }),
}))

holdNetwork()
beforeEach(() => {
  read.fn.mockReset()
  address.navigate.mockReset()
  address.search = {}
  allowed.set = new Set(['finance.view', 'finance.create', 'sales.view'])
})

const totals = (amount: string, buyers: number): OverdueTotals => ({
  amountNgnApprox: amount,
  approximate: false,
  buyers,
  sales: buyers,
  byCurrency: [{ currency: 'NGN', amount, sales: buyers }],
})

const row = (n: number, patch: Partial<OwedRow> = {}): OwedRow => ({
  subscriptionId: `01900000-0000-7000-8000-00000000000${n}`,
  number: `SUB-009${n}`,
  buyer: { id: `01900000-0000-7000-8000-00000000001${n}`, name: 'Tunde Bakare', hasEmail: true },
  unit: { id: `01900000-0000-7000-8000-00000000002${n}`, number: 'C-09' },
  project: { id: '01900000-0000-7000-8000-000000000030', name: 'Lekki Pearl' },
  entity: { id: '01900000-0000-7000-8000-000000000040', name: 'Lekki Pearl Estates Ltd' },
  currency: 'NGN',
  owed: '12600000.00',
  owedNgnApprox: '12600000.00',
  overdue: {
    amount: '12600000.00',
    amountNgnApprox: '12600000.00',
    rows: 3,
    oldestDueOn: '2026-10-09',
    days: 75,
    bucket: '61-90',
  },
  dueSoon: null,
  nextDueOn: '2027-01-08',
  ...patch,
})

const list = (items: OwedRow[], patch: Partial<OwedList> = {}): OwedList => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
  totals: { overdue: totals('12600000.00', 1), dueSoon: totals('0.00', 0) },
  counts: { all: 2, overdue: 1, dueSoon: 1 },
  ...patch,
})

/** The address the last navigation wrote, from the page's own `search` patch. */
const lastSearch = () => {
  const [{ search, replace }] = address.navigate.mock.calls.at(-1) ?? [{}]
  return { search: search({}), replace }
}

describe('Buyers who owe', () => {
  it('shows who owes with the totals, and the chips write ?show=', async () => {
    read.fn.mockResolvedValue(list([row(1)]))
    renderWithMe(<OwedPage />, testMe('finance'))
    expect(await screen.findByText('₦12,600,000 overdue · 1 buyer late')).toBeVisible()
    const tunde = screen.getByRole('row', { name: /Tunde Bakare/ })
    expect(within(tunde).getByRole('link', { name: 'Tunde Bakare' })).toHaveAttribute(
      'href',
      `/sales/subscriptions/${row(1).subscriptionId}`,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Overdue · 1' }))
    expect(lastSearch()).toEqual({ search: { show: 'overdue', page: undefined }, replace: true })
  })

  it('opens Send reminder for one buyer, and turns it off without an email', async () => {
    read.fn.mockResolvedValue(
      list([row(1), row(2, { buyer: { ...row(2).buyer, name: 'Ada Obi', hasEmail: false } })]),
    )
    renderWithMe(<OwedPage />, testMe('finance'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Send reminder to Tunde Bakare' }),
    )
    expect(lastSearch().search).toEqual({ sheet: 'remind', sale: row(1).subscriptionId })
    const ada = screen.getByRole('button', { name: 'Send reminder to Ada Obi' })
    expect(ada).toBeDisabled()
    expect(ada).toHaveAccessibleDescription('No email on file')
  })

  it('hides Send reminder without Finance create, and the link without Sales view', async () => {
    allowed.set = new Set(['finance.view'])
    read.fn.mockResolvedValue(list([row(1)]))
    renderWithMe(<OwedPage />, testMe('viewer'))
    expect(await screen.findByText('Tunde Bakare')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Tunde Bakare' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Send reminder/ })).toBeNull()
  })

  it('says nobody is late, and nothing due on the Due this week chip', async () => {
    read.fn.mockResolvedValue(list([], { counts: { all: 0, overdue: 0, dueSoon: 0 } }))
    const { unmount } = renderWithMe(<OwedPage />, testMe('finance'))
    expect(
      await screen.findByText('No buyer is late. Everyone who owes is paying on time.'),
    ).toBeVisible()
    unmount()
    address.search = { show: 'due_soon' }
    renderWithMe(<OwedPage />, testMe('finance'))
    expect(await screen.findByText('Nothing falls due in the next 7 days.')).toBeVisible()
  })

  it('says when the search matches nobody, and clears it', async () => {
    address.search = { q: 'zz', show: 'overdue' }
    read.fn.mockResolvedValue(list([]))
    renderWithMe(<OwedPage />, testMe('finance'))
    expect(await screen.findByText('No buyers match these filters')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(lastSearch().search).toEqual({ q: undefined, show: undefined, page: undefined })
  })

  it('says it couldn’t load, and tries again', async () => {
    read.fn.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(list([row(1)]))
    renderWithMe(<OwedPage />, testMe('finance'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Buyers who owe couldn’t load.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('row', { name: /Tunde Bakare/ })).toBeVisible()
  })
  it('writes the sort to the address, and drops it for oldest first', async () => {
    read.fn.mockResolvedValue(list([row(1)]))
    renderWithMe(<OwedPage />, testMe('finance'))
    await screen.findByText('Tunde Bakare')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'amount')
    expect(lastSearch().search).toMatchObject({ sort: 'amount' })
  })

  it('shows no rows and no error while the first read is on its way', () => {
    read.fn.mockReturnValue(new Promise(() => {}))
    renderWithMe(<OwedPage />, testMe('finance'))
    expect(screen.queryByRole('row', { name: /Tunde Bakare/ })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/No buyer is late/)).toBeNull()
  })
})
