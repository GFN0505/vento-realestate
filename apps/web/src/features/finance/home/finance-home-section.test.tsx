import { screen } from '@testing-library/react'
import type { FinanceHome } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { FinanceHomeSection } from './finance-home-section'

const read = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('./finance-home-queries', () => ({
  financeHomeQuery: () => ({ queryKey: ['t-home'], queryFn: read.fn, retry: false }),
}))
vi.mock('@/features/projects/home/use-home-filter', () => ({
  useHomeFilter: () => ({ entityId: undefined, projectId: undefined }),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    search,
    'aria-label': label,
  }: {
    children: ReactNode
    to: string
    search?: (prev: Record<string, unknown>) => Record<string, unknown>
    'aria-label'?: string
  }) => (
    <a href={to} aria-label={label} data-search={JSON.stringify(search?.({ entity: 'e' }) ?? {})}>
      {children}
    </a>
  ),
}))

holdNetwork()

const VG = '0193a000-0000-7000-8000-00000000a001'
const home = (patch: Partial<FinanceHome> = {}): FinanceHome => ({
  overdue: {
    amountNgnApprox: '0.00',
    approximate: false,
    buyers: 0,
    sales: 0,
    byCurrency: [],
  },
  collected: { amountNgn: '0.00', count: 0, dueThisMonthNgn: '0.00', paidOfDuePercent: null },
  refundsDue: [],
  refundsDueMore: 0,
  billsDue: [],
  billsDueMore: 0,
  ...patch,
})

describe('the Finance home’s WHT rows', () => {
  it('open Taxes on the period’s month with Record remittance on its tax office', async () => {
    read.fn.mockResolvedValue(
      home({
        whtDue: [
          {
            key: { entityId: VG, month: '2026-12', authority: 'state', state: 'Akwa Ibom' },
            label: 'Remit December WHT · ₦40,000.00 to the Akwa Ibom State IRS',
            companyName: 'Victoria Gardens Dev. Ltd',
            amount: '40000.00',
            dueOn: '2027-01-21',
            dueWords: '3 days overdue',
            overdue: true,
          },
        ],
        whtDueMore: 0,
      }),
    )
    renderWithMe(<FinanceHomeSection />, testMe('finance'))
    const row = await screen.findByRole('link', { name: /^Record remittance: Remit December WHT/ })
    expect(row.getAttribute('href')).toBe('/finance/taxes')
    expect(JSON.parse(row.getAttribute('data-search') ?? '{}')).toEqual({
      entity: 'e',
      month: '2026-12',
      sheet: 'remit',
      period: `${VG}~Akwa Ibom`,
    })
    expect(row).toHaveAccessibleName(/3 days overdue$/)
  })

  it('with nothing due, says the queue is clear of WHT too', async () => {
    read.fn.mockResolvedValue(home({ whtDue: [], whtDueMore: 0 }))
    renderWithMe(<FinanceHomeSection />, testMe('finance'))
    expect(
      await screen.findByText('No refunds, bills or WHT to pay. You’re clear for today.'),
    ).toBeVisible()
  })
})

describe('the Finance home’s Unmatched money in row', () => {
  it('opens the queue for the picked company with Review payments', async () => {
    read.fn.mockResolvedValue(home({ unmatched: { count: 2, naira: '3100000.00' } }))
    renderWithMe(<FinanceHomeSection />, testMe('finance'))
    const row = await screen.findByRole('link', { name: /^Review payments: 2 payments/ })
    expect(row.getAttribute('href')).toBe('/finance/unmatched')
    expect(JSON.parse(row.getAttribute('data-search') ?? '{}')).toEqual({ entity: 'e' })
  })
})
