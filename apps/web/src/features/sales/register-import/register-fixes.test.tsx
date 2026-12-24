import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { todayInLagos } from '@vento/ui/lib/format'
import { describe, expect, it } from 'vitest'
import { BUYER, fixesFixture, rowFixture } from './register.fixture'
import { RowFixes } from './register-fixes'

const problem = (code: string, message: string) => ({
  field: 'unitNumber',
  code,
  message,
  severity: 'error' as const,
})

describe('a preview row’s fixes', () => {
  it('says the problem and skips the row', async () => {
    const fixes = fixesFixture()
    const row = rowFixture({
      status: 'needs_fix',
      problems: [
        problem(
          'sale_not_before_import',
          'Only sales made before today can be imported. Record new sales with Reserve or Subscribe.',
        ),
      ],
    })
    render(<RowFixes row={row} areas={[]} fixes={fixes} />)
    expect(screen.getByText(/Only sales made before today can be imported/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Skip row 4' }))
    expect(fixes.fixRow).toHaveBeenCalledWith(row, { kind: 'skip' })
  })

  it('includes a skipped row again, and hides its errors meanwhile', async () => {
    const fixes = fixesFixture()
    const row = rowFixture({
      status: 'skipped',
      problems: [problem('unit_taken', 'A-01 is already sold in Vento Real Estate.')],
    })
    render(<RowFixes row={row} areas={[]} fixes={fixes} />)
    expect(screen.queryByText(/already sold/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Include row 4' }))
    expect(fixes.fixRow).toHaveBeenCalledWith(row, { kind: 'unskip' })
  })

  it('asks a buyer abroad for their time zone', async () => {
    const fixes = fixesFixture()
    const row = rowFixture({
      status: 'needs_fix',
      buyer: { ...BUYER, country: 'US' },
      problems: [
        {
          field: 'country',
          code: 'time_zone_needed',
          message: 'Pick the buyer’s time zone.',
          severity: 'error',
        },
      ],
    })
    render(<RowFixes row={row} areas={[]} fixes={fixes} />)
    await userEvent.selectOptions(screen.getByLabelText('Time zone for row 4'), 'Chicago')
    expect(fixes.fixRow).toHaveBeenCalledWith(row, { kind: 'timeZone', tz: 'America/Chicago' })
  })

  it('leaves how an amount was read to the line above the rows', () => {
    const row = rowFixture({
      problems: [
        {
          field: 'contractPrice',
          code: 'money_read_as',
          message: 'Read 85m as ₦85,000,000.00',
          severity: 'note',
        },
      ],
    })
    render(<RowFixes row={row} areas={[]} fixes={fixesFixture()} />)
    expect(screen.queryByText(/Read 85m/)).toBeNull()
  })

  it('takes no paid-as-at date after today', () => {
    const row = rowFixture({
      status: 'needs_fix',
      problems: [
        { field: 'paidAsAt', code: 'as_at_missing', message: 'Add the date.', severity: 'error' },
      ],
    })
    render(<RowFixes row={row} areas={[]} fixes={fixesFixture()} />)
    expect(screen.getByLabelText('Paid as at, row 4')).toHaveAttribute('max', todayInLagos())
  })
})
