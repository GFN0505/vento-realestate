import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ScheduleLine } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { subscriptionFixture } from '@/features/subscriptions/detail/subscription.fixture'
import { PlanCard } from './plan-card'

const row = (n: number, patch: Partial<ScheduleLine>): ScheduleLine => ({
  id: `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  position: n,
  kind: 'instalment',
  instalmentNumber: 3,
  label: 'Instalment 3',
  dueOn: '2027-03-14',
  amount: '2479167.00',
  currency: 'NGN',
  paid: '0.00',
  status: 'upcoming',
  part: false,
  voidReason: null,
  ...patch,
})

/** Adaeze after a reschedule: instalment 3 split, its old row voided `rescheduled`. */
const schedule = [
  row(1, { status: 'void', voidReason: 'rescheduled', paid: '1000000.00' }),
  row(2, { amount: '1000000.00', paid: '1000000.00', status: 'paid', part: true }),
  row(3, { instalmentNumber: 4, label: 'Instalment 4', dueOn: '2027-04-14', amount: '1784723.00' }),
]

const card = (rescheduledOn: string | null = '2027-03-22') =>
  render(
    <PlanCard
      money={subscriptionFixture().money}
      schedule={schedule}
      planLine="24 months · deposit ₦25,500,000.00"
      rate={null}
      rescheduledOn={rescheduledOn}
    />,
  )

describe('the payment plan card after a reschedule', () => {
  it('says when it was rescheduled beside the plan as sold', () => {
    card()
    expect(
      screen.getByText('24 months · deposit ₦25,500,000.00 · rescheduled 22 Mar 2027'),
    ).toBeVisible()
  })

  it('marks the kept paid part and hides the replaced row', () => {
    card()
    const rows = within(screen.getByRole('table', { name: 'Payment schedule' })).getAllByRole('row')
    // The header, the part row and instalment 4: the voided instalment 3 isn't listed.
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent('Instalment 3 · part')
    expect(rows[1]).toHaveTextContent('₦1,000,000.00')
    expect(rows[2]).toHaveTextContent('Instalment 4')
  })

  it('keeps the plan line alone when never rescheduled', () => {
    card(null)
    expect(screen.getByText('24 months · deposit ₦25,500,000.00')).toBeVisible()
  })
})

describe('the payment plan card on a phone and when long', () => {
  it('lists the part marker in the phone’s card list too', () => {
    card()
    const list = within(screen.getByRole('list', { name: 'Payment schedule' }))
    const items = list.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Instalment 3 · part')
    expect(list.queryByText('2,479,167.00', { exact: false })).toBeNull()
  })

  it('still shows rows an ending voided, but never the ones a reschedule replaced', () => {
    render(
      <PlanCard
        money={subscriptionFixture().money}
        schedule={[
          row(1, { status: 'void', voidReason: 'rescheduled', label: 'Instalment 1' }),
          row(2, { status: 'void', voidReason: 'ended', label: 'Instalment 2' }),
        ]}
        planLine="24 months"
        rate={null}
      />,
    )
    expect(screen.queryByText('Instalment 1')).toBeNull()
    expect(screen.getAllByText('Instalment 2').length).toBeGreaterThan(0)
  })

  it('folds a long rescheduled plan at six rows and opens it with Show all N rows', async () => {
    const long = Array.from({ length: 9 }, (_, i) =>
      row(i + 1, { instalmentNumber: i + 1, label: `Instalment ${i + 1}`, status: 'upcoming' }),
    )
    render(
      <PlanCard
        money={subscriptionFixture().money}
        schedule={long}
        planLine="9 months"
        rate={null}
        rescheduledOn="2027-03-22"
      />,
    )
    const more = screen.getByRole('button', { name: 'Show all 9 rows' })
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(7)
    await userEvent.click(more)
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(10)
    expect(screen.queryByRole('button', { name: 'Show all 9 rows' })).toBeNull()
  })

  it('shows ≈ ₦ under a foreign amount at the plan’s rate', () => {
    render(
      <PlanCard
        money={subscriptionFixture().money}
        schedule={[row(1, { currency: 'GBP', amount: '2450.00' })]}
        planLine="12 months"
        rate="1960.000000"
      />,
    )
    expect(screen.getAllByText('≈ ₦4,802,000.00').length).toBeGreaterThan(0)
  })
})
