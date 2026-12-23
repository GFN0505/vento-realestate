import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RescheduleHistory } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { EarlierSchedules, rescheduleHistoryQuery } from './earlier-schedules'

holdNetwork()

const SALE = '01900000-0000-7000-8000-000000000098'

const history: RescheduleHistory = {
  items: [
    {
      version: 1,
      months: 12,
      firstDueOn: '2026-05-01',
      replacedOn: '2026-12-20',
      askedBy: 'Grace Umeh',
      approvedBy: ['Aisha Bello'],
      reason: 'more_time',
      note: 'Bonus comes in February',
      currency: 'NGN',
      rows: [
        {
          label: 'Instalment 3',
          dueOn: '2026-07-01',
          amount: '2479167.00',
          paid: '2479167.00',
          part: false,
          status: 'paid',
        },
        {
          label: 'Instalment 4',
          dueOn: '2026-08-01',
          amount: '2479167.00',
          paid: '1000000.00',
          part: false,
          status: 'partially_paid',
        },
        {
          label: 'Instalment 5',
          dueOn: '2026-09-01',
          amount: '2479167.00',
          paid: '0.00',
          part: false,
          status: 'overdue',
        },
      ],
    },
  ],
}

function show(
  rescheduled: { count: number; lastOn: string } | null,
  seed: boolean | RescheduleHistory = true,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (seed) {
    const data = seed === true ? history : seed
    queryClient.setQueryData(rescheduleHistoryQuery(SALE).queryKey, data)
  }
  render(
    <QueryClientProvider client={queryClient}>
      <EarlierSchedules s={{ id: SALE, rescheduled }} />
    </QueryClientProvider>,
  )
}

describe('Earlier schedules', () => {
  it('shows nothing for a sale never rescheduled', () => {
    show(null)
    expect(screen.queryByRole('button', { name: /Earlier schedules/ })).toBeNull()
  })

  it('says how many, and asks for nothing until opened', () => {
    show({ count: 1, lastOn: '2026-12-20' }, false)
    const toggle = screen.getByRole('button', { name: 'Earlier schedules (1)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('lists each version with who asked and approved, the reason and Why?', async () => {
    show({ count: 1, lastOn: '2026-12-20' })
    await userEvent.click(screen.getByRole('button', { name: 'Earlier schedules (1)' }))
    expect(
      screen.getByRole('heading', {
        name: 'Version 1 · 12 monthly instalments from 1 May 2026 · replaced 20 Dec 2026',
      }),
    ).toBeVisible()
    expect(screen.getByText('Asked by Grace Umeh · approved by Aisha Bello')).toBeVisible()
    expect(screen.getByText('Buyer asked for more time')).toBeVisible()
    expect(screen.getByText('Bonus comes in February')).toBeVisible()
  })

  it('keeps paid money as it was and strikes only the unpaid part it replaced', async () => {
    show({ count: 1, lastOn: '2026-12-20' })
    await userEvent.click(screen.getByRole('button', { name: 'Earlier schedules (1)' }))
    expect(screen.getByText('Replaced 20 Dec 2026')).toBeVisible()
    const rows = within(
      screen.getByRole('list', { name: 'Version 1 rows · Replaced 20 Dec 2026' }),
    ).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    const [paid, part, unpaid] = rows as HTMLElement[]
    expect(paid).toHaveTextContent('₦2,479,167.00 paid')
    expect(within(paid as HTMLElement).getByText('₦2,479,167.00').tagName).not.toBe('DEL')
    expect(part).toHaveTextContent('₦1,000,000.00 paid · ₦1,479,167.00 replaced')
    expect(within(part as HTMLElement).getByText('₦1,479,167.00').tagName).toBe('DEL')
    expect(unpaid).toHaveTextContent('replaced')
    expect(within(unpaid as HTMLElement).getByText('₦2,479,167.00').tagName).toBe('DEL')
    expect(document.querySelector('del')?.textContent).not.toContain('paid')
  })

  it('folds a long version as the live plan does, with Show all and Show fewer', async () => {
    const rows = Array.from({ length: 10 }, (_, k) => ({
      label: `Instalment ${k + 1}`,
      dueOn: `2027-${String(k + 1).padStart(2, '0')}-01`,
      amount: '1000000.00',
      paid: '0.00',
      part: false,
      status: 'upcoming' as const,
    }))
    const long = { items: [{ ...history.items[0], rows } as RescheduleHistory['items'][number]] }
    show({ count: 1, lastOn: '2026-12-20' }, long)
    await userEvent.click(screen.getByRole('button', { name: 'Earlier schedules (1)' }))
    const list = () => screen.getByRole('list', { name: /Version 1 rows/ })
    expect(within(list()).getAllByRole('listitem')).toHaveLength(6)
    await userEvent.click(screen.getByRole('button', { name: 'Show all 10 rows' }))
    expect(within(list()).getAllByRole('listitem')).toHaveLength(10)
    await userEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(within(list()).getAllByRole('listitem')).toHaveLength(6)
  })
})

describe('Earlier schedules when it cannot load', () => {
  it('says so and Try again asks once more', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
    )
    render(
      <QueryClientProvider client={queryClient}>
        <EarlierSchedules s={{ id: SALE, rescheduled: { count: 1, lastOn: '2026-12-20' } }} />
      </QueryClientProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Earlier schedules (1)' }))
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      "Earlier schedules couldn't load",
    )
    const errors = () =>
      queryClient.getQueryState(rescheduleHistoryQuery(SALE).queryKey)?.errorUpdateCount ?? 0
    const before = errors()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await vi.waitFor(() => expect(errors()).toBeGreaterThan(before), { timeout: 5000 })
  }, 15_000)

  it('keeps the versions closed again after a second click', async () => {
    show({ count: 1, lastOn: '2026-12-20' })
    const toggle = screen.getByRole('button', { name: 'Earlier schedules (1)' })
    await userEvent.click(toggle)
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})
