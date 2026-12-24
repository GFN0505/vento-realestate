import { screen } from '@testing-library/react'
import type { SalesHome } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { salesHomeQuery } from '../units/units-queries'
import { SalesQueue } from './sales-queue'

type LinkProps = {
  to: string
  params?: Record<string, string | undefined>
  search?: (prev: Record<string, unknown>) => Record<string, unknown>
  children: ReactNode
  'aria-label'?: string
  className?: string
}

// The link's address as the router would build it, so the test reads where each row goes.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params = {}, search, children, ...rest }: LinkProps) => {
    const path = to.replace(/\{-\$(\w+)\}/, (_m, key: string) => params[key] ?? '')
    const query = new URLSearchParams(
      Object.entries(search?.({}) ?? {}).flatMap(([k, v]) =>
        v === undefined ? [] : [[k, String(v)]],
      ),
    )
    return (
      <a href={`${path.replace(/\/$/, '')}${query.size ? `?${query}` : ''}`} {...rest}>
        {children}
      </a>
    )
  },
}))
vi.mock('@/features/projects/home/use-home-filter', () => ({
  useHomeFilter: () => ({ entityId: undefined, projectId: undefined }),
}))

holdNetwork()

const allocation = (n: number) => ({
  subscriptionId: `0190000${n}-0000-7000-8000-000000000000`,
  number: `SUB-014${n}`,
  unitNumber: `A-1${n}`,
  projectName: 'Victoria Gardens Phase 2',
  buyerName: 'Adaeze Okonkwo',
  percentPaid: 52,
})

function home(queue: Partial<SalesHome['queue']>) {
  const data = {
    queue: {
      applications: [],
      more: 0,
      allocations: [],
      allocationsMore: 0,
      promises: [],
      promisesMore: 0,
      ...queue,
    },
  } as unknown as SalesHome
  renderWithMe(<SalesQueue />, testMe('sales'), undefined, (qc) =>
    qc.setQueryData(salesHomeQuery(undefined, undefined).queryKey, data),
  )
}

describe('the Sales queue on Home', () => {
  it('opens the subscription on its confirm from Issue allocation letter', () => {
    home({ allocations: [allocation(4)] })
    expect(screen.getByText('A-14 ready for allocation')).toBeVisible()
    // Once beside the title on phones, once at the row's end on a computer.
    expect(screen.getAllByText('52% paid')).toHaveLength(2)
    const link = screen.getByRole('link', { name: /^Issue allocation letter: A-14 ready/ })
    expect(link).toHaveAttribute(
      'href',
      `/sales/subscriptions/${allocation(4).subscriptionId}?allocate=1`,
    )
  })

  it('goes to Subscriptions on Ready to allocate with Show all beyond five', () => {
    home({ allocations: [1, 2, 3, 4, 5].map(allocation), allocationsMore: 3 })
    expect(screen.getByRole('link', { name: 'Show all 8' })).toHaveAttribute(
      'href',
      '/sales/subscriptions?status=ready_to_allocate',
    )
  })

  it('puts "promised to pay today" first and opens the subscription', () => {
    home({
      allocations: [allocation(4)],
      promises: [
        {
          subscriptionId: allocation(8).subscriptionId,
          number: 'SUB-0098',
          buyerName: 'Tunde Bakare',
          unitNumber: 'C-09',
          amount: '12600000.00',
          currency: 'NGN',
        },
      ],
    })
    const links = screen.getAllByRole('link')
    expect(links[0]).toHaveAccessibleName(/^Open subscription: Tunde Bakare promised to pay today/)
    expect(links[0]).toHaveAttribute('href', `/sales/subscriptions/${allocation(8).subscriptionId}`)
    expect(screen.getByText('C-09 · ₦12,600,000.00 overdue')).toBeVisible()
  })

  it('says the queue is clear', () => {
    home({})
    expect(screen.getByText('No sales are ready for allocation.')).toBeVisible()
  })
})
