import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ScheduleTable, type ScheduleTableRow } from './schedule-table'

const row = (n: number, status: ScheduleTableRow['status']): ScheduleTableRow => ({
  key: String(n),
  label: `Instalment ${n}`,
  dueOn: `2026-${String(n).padStart(2, '0')}-02`,
  amount: '1000000.00',
  currency: 'NGN',
  amountNgn: null,
  status,
})

describe('the schedule’s paid rows', () => {
  it('says Show while folded and Hide once open, and folds again', async () => {
    const rows = [row(1, 'paid'), row(2, 'paid'), row(3, 'paid'), row(4, 'due'), row(5, 'upcoming')]
    render(<ScheduleTable rows={rows} caption="Schedule" />)
    const toggle = screen.getByRole('button', { name: /paid rows/ })
    expect(toggle).toHaveTextContent(/^Show \d paid rows$/)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveTextContent(/^Hide \d paid rows$/)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})
