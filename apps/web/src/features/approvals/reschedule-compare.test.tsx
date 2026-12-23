import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildReschedule, type RescheduleRequestView } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { tundeStart } from '@/features/subscriptions/detail/reschedule/reschedule.fixture'
import { holdNetwork } from '@/test/hold-network'
import { RescheduleCompare, rescheduleRequestViewQuery } from './reschedule-compare'
import { newRows } from './reschedule-compare-rows'

holdNetwork()

const REQUEST = '01900000-0000-7000-8000-0000000000c1'

/** Tunde's request: 12 months from 1 Feb 2027, frozen as `requestView` gives it. */
function tundeView(): RescheduleRequestView {
  const start = tundeStart()
  const built = buildReschedule({
    lines: start.lines,
    currency: 'NGN',
    ngnRate: null,
    months: 12,
    nextDueOn: '2027-02-01',
    today: start.today,
  })
  if (!built.totals) throw new Error('Tunde’s fixture should build')
  return {
    status: 'pending',
    subscriptionId: start.subscription.id,
    inputs: { months: 12, nextDueOn: '2027-02-01' },
    reason: 'more_time',
    note: 'Bonus in February',
    now: start.lines.map((l) => ({
      label: l.label,
      dueOn: l.dueOn,
      amount: l.amount,
      paid: l.paid,
      part: false,
      status: l.paid === l.amount ? 'paid' : l.dueOn < start.today ? 'overdue' : 'upcoming',
    })),
    new: built.rows,
    totals: built.totals,
    currency: 'NGN',
    rate: null,
  }
}

function show(view: RescheduleRequestView) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(rescheduleRequestViewQuery(REQUEST).queryKey, view)
  render(
    <QueryClientProvider client={queryClient}>
      <RescheduleCompare requestId={REQUEST} />
    </QueryClientProvider>,
  )
}

describe('RescheduleCompare', () => {
  it('shows the current and the new schedule side by side', () => {
    show(tundeView())
    const now = screen.getByRole('region', { name: 'Now schedule' })
    const next = screen.getByRole('region', { name: 'New schedule' })
    expect(within(now).getByRole('heading', { name: 'Now' })).toBeInTheDocument()
    expect(within(next).getAllByText('₦2,450,000.00').length).toBeGreaterThan(0)
    expect(within(now).getAllByText('Overdue').length).toBeGreaterThan(0)
    expect(screen.getByText('No interest or charges are added.')).toBeInTheDocument()
  })

  it('opens the new rows six at a time, then Show all 12 rows', async () => {
    show(tundeView())
    const next = screen.getByRole('region', { name: 'New schedule' })
    expect(within(next).getAllByRole('listitem')).toHaveLength(6)
    await userEvent.click(within(next).getByRole('button', { name: 'Show all 12 rows' }))
    expect(within(next).getAllByRole('listitem')).toHaveLength(12)
  })

  it('keeps the current schedule behind Show the current schedule on phones', async () => {
    show(tundeView())
    const toggle = screen.getByRole('button', { name: 'Show the current schedule' })
    const now = screen.getByRole('region', { name: 'Now schedule' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(now).toHaveClass('max-md:hidden')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAccessibleName('Hide the current schedule')
    expect(now).not.toHaveClass('max-md:hidden')
  })

  it('folds the rows again with Show fewer, keeping focus on the button', async () => {
    show(tundeView())
    const next = screen.getByRole('region', { name: 'New schedule' })
    await userEvent.click(within(next).getByRole('button', { name: 'Show all 12 rows' }))
    const fewer = within(next).getByRole('button', { name: 'Show fewer' })
    expect(fewer).toHaveFocus()
    await userEvent.click(fewer)
    expect(within(next).getAllByRole('listitem')).toHaveLength(6)
  })

  it('calls the frozen rows When asked once the request is decided or expired', () => {
    show({ ...tundeView(), status: 'expired' })
    expect(screen.getByRole('region', { name: 'When asked schedule' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Now schedule' })).toBeNull()
  })

  it('lists the new rows by due date, a kept part after the earlier new rows', () => {
    const view = tundeView()
    const kept = { ...view.new[0], label: 'Instalment 7', part: true, dueOn: '2027-07-30' }
    if (!view.new[0]) throw new Error('expected new rows')
    const rows = newRows({ ...view, new: [kept as (typeof view.new)[number], ...view.new] })
    expect(rows.map((r) => r.dueOn)).toEqual([...rows.map((r) => r.dueOn)].sort())
    expect(rows.find((r) => r.part)?.partNote).toBe('part · paid')
  })
})

describe('RescheduleCompare when it cannot load', () => {
  function showFailing(status: number, body = '{}') {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(body, { status, headers: { 'content-type': 'application/json' } }),
        ),
      ),
    )
    render(
      <QueryClientProvider client={queryClient}>
        <RescheduleCompare requestId={REQUEST} />
      </QueryClientProvider>,
    )
    return queryClient
  }

  it('says the schedules could not load and Try again asks once more', async () => {
    const queryClient = showFailing(500)
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      "The schedules couldn't load",
    )
    const errors = () =>
      queryClient.getQueryState(rescheduleRequestViewQuery(REQUEST).queryKey)?.errorUpdateCount ?? 0
    const before = errors()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await vi.waitFor(() => expect(errors()).toBeGreaterThan(before), { timeout: 5000 })
  }, 15_000)

  it('collapses the current schedule again on a second click of the phone toggle', async () => {
    show(tundeView())
    const toggle = screen.getByRole('button', { name: 'Show the current schedule' })
    await userEvent.click(toggle)
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})
