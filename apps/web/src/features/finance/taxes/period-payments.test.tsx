import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PeriodPayment } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { MonthPicker } from './month-picker'
import { PeriodPayments } from './period-payments'
import { NRS_KEY } from './taxes.fixture'

const api = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./taxes-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./taxes-queries')>()),
  periodPaymentsQuery: (input: { filter: string; page: number }) => ({
    queryKey: ['t-payments', input.filter, input.page],
    queryFn: () => api.read(input),
    retry: false,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const payment = (patch: Partial<PeriodPayment> = {}): PeriodPayment => ({
  paymentId: '0193a000-0000-7000-8000-00000000f001',
  paidOn: '2026-12-12',
  bill: { id: '0193a000-0000-7000-8000-00000000f002', number: 'BILL-0001' },
  vendor: {
    id: '0193a000-0000-7000-8000-00000000f003',
    name: 'BUA Distributors Ltd',
    tin: '20417765-0001',
  },
  lines: [
    {
      category: 'supply_goods',
      rate: '2.0000',
      doubled: false,
      base: '19600000.00',
      amount: '392000.00',
    },
  ],
  wht: '392000.00',
  remittance: null,
  creditNote: null,
  reversalWaiting: false,
  ...patch,
})

function renderPayments(filter?: 'left' | 'remitted') {
  const onFilter = vi.fn()
  renderWithMe(
    <PeriodPayments
      id="p"
      periodKey={{ ...NRS_KEY }}
      filter={filter}
      page={1}
      onFilter={onFilter}
      onPage={vi.fn()}
    />,
    testMe('finance'),
  )
  return onFilter
}

describe('Show payments', () => {
  it('lists each payment with its vendor, TIN, bill, rate on its base and WHT', async () => {
    api.read.mockResolvedValue({
      items: [
        payment(),
        payment({
          paymentId: '0193a000-0000-7000-8000-00000000f011',
          vendor: { id: 'v2', name: 'Ade Okafor', tin: 'No TIN' },
          lines: [
            {
              category: 'building_construction',
              rate: '10.0000',
              doubled: true,
              base: '400000.00',
              amount: '40000.00',
            },
          ],
          wht: '40000.00',
          creditNote: { id: 'c', number: 'WHT-CN-0002', cancelled: false },
        }),
      ],
      page: 1,
      pageSize: 20,
      total: 2,
    })
    renderPayments()
    const list = await screen.findByRole('list', { name: 'Payments' })
    const [bua, ade] = within(list)
      .getAllByRole('listitem')
      .filter((li) => li.parentElement === list)
    expect(bua).toHaveTextContent('BUA Distributors Ltd')
    expect(bua).toHaveTextContent('TIN 20417765-0001 · BILL-0001')
    expect(bua).toHaveTextContent(
      'TIN 20417765-0001 · BILL-00012% on ₦19,600,000.00 · supply of goods',
    )
    expect(bua).toHaveTextContent('Left to remit')
    expect(ade).toHaveTextContent('TIN not on file')
    expect(ade).toHaveTextContent('10% on ₦400,000.00 · building construction · doubled: no TIN')
    expect(ade).toHaveTextContent('WHT-CN-0002')
  })

  it('filters by what is left or remitted, All back to none', async () => {
    api.read.mockResolvedValue({ items: [], page: 1, pageSize: 20, total: 0 })
    const onFilter = renderPayments('left')
    expect(await screen.findByText('No payments match this filter.')).toBeVisible()
    expect(api.read).toHaveBeenCalledWith(expect.objectContaining({ filter: 'left' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remitted' }))
    expect(onFilter).toHaveBeenLastCalledWith('remitted')
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(onFilter).toHaveBeenLastCalledWith(undefined)
  })

  it('a failed read offers Try again', async () => {
    api.read.mockRejectedValue(new Error('offline'))
    renderPayments()
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible()
  })
})

describe('the month', () => {
  it('moves back and forward, never past this month', async () => {
    const onPick = vi.fn()
    renderWithMe(
      <MonthPicker month="2026-12" label="December 2026" latest="2026-12" onPick={onPick} />,
      testMe('finance'),
    )
    expect(screen.getByText('December 2026')).toBeVisible()
    const next = screen.getByRole('button', { name: 'Next month' })
    // Off but focusable: pressing it does nothing.
    expect(next).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(next)
    expect(onPick).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(onPick).toHaveBeenCalledWith('2026-11')
  })
})
