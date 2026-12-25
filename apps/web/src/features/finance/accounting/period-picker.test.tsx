import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EARLIEST_DATE_MESSAGE, ledgerPresets, PERIOD_ORDER_MESSAGE } from '@vento/shared'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { type Period, PeriodPicker } from './period-picker'

const PRESETS = ledgerPresets('2026-12-25', '2026-11-30', 1)

function open(value: Period = {}) {
  const onChange = vi.fn()
  render(<PeriodPicker value={value} onChange={onChange} presets={PRESETS} allowAll />)
  return { onChange, trigger: screen.getByRole('button', { name: /^Period: / }) }
}

const type = async (from: string, to: string) => {
  if (from) await userEvent.type(screen.getByLabelText('From'), from)
  if (to) await userEvent.type(screen.getByLabelText('To'), to)
  await userEvent.click(screen.getByRole('button', { name: 'Apply dates' }))
}

// In January, This month and Year to date are the same days.
const JANUARY = ledgerPresets('2026-01-15', null, 1)

/** The picker with its value held, as the address holds it. */
function Held() {
  const [value, setValue] = useState<Period>({})
  return <PeriodPicker value={value} onChange={setValue} presets={JANUARY} allowAll />
}

describe('PeriodPicker', () => {
  it('refuses a start after the end, in place, until a date changes', async () => {
    const { onChange, trigger } = open()
    await userEvent.click(trigger)
    await type('2026-12-31', '2026-12-01')
    expect(screen.getByText(PERIOD_ORDER_MESSAGE)).toBeVisible()
    expect(screen.getByLabelText('From')).toHaveAttribute('aria-invalid', 'true')
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.clear(screen.getByLabelText('From'))
    expect(screen.queryByText(PERIOD_ORDER_MESSAGE)).toBeNull()
  })

  it.each([
    ['one day', '2026-12-25', '2026-12-25'],
    ['only a start', '2026-12-01', ''],
    ['only an end', '', '2028-02-29'],
  ])('applies %s', async (_name, from, to) => {
    const { onChange, trigger } = open()
    await userEvent.click(trigger)
    await type(from, to)
    expect(onChange).toHaveBeenCalledWith({ from: from || undefined, to: to || undefined })
  })

  it('names a preset’s dates by the preset, and marks it chosen', async () => {
    const month = PRESETS[0]
    const { trigger } = open({ from: month?.from, to: month?.to })
    expect(trigger).toHaveAccessibleName('Period: This month')
    await userEvent.click(trigger)
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('leaves the period out with All dates', async () => {
    const { onChange, trigger } = open({ from: '2026-12-02', to: '2026-12-03' })
    await userEvent.click(trigger)
    await userEvent.click(screen.getByRole('button', { name: 'All dates' }))
    expect(onChange).toHaveBeenCalledWith({})
  })

  it('refuses a year before 1900 in place, never asking the server', async () => {
    const { onChange, trigger } = open()
    await userEvent.click(trigger)
    await type('0202-12-01', '')
    expect(screen.getByText(EARLIEST_DATE_MESSAGE)).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the label and tick on the preset picked when two give the same dates', async () => {
    render(<Held />)
    const trigger = screen.getByRole('button', { name: /^Period: / })
    await userEvent.click(trigger)
    await userEvent.click(screen.getByRole('button', { name: 'Year to date' }))
    expect(trigger).toHaveAccessibleName('Period: Year to date')
    await userEvent.click(trigger)
    expect(screen.getByRole('button', { name: 'Year to date' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})
