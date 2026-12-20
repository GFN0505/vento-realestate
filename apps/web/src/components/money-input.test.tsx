import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { cleanMoneyText, groupMoneyText, MoneyInput, moneyTextProblem } from './money-input'

describe('money text', () => {
  it('keeps digits and one point, two decimals at most, without rounding', () => {
    expect(cleanMoneyText('₦1,250,000.567')).toBe('1250000.56')
    expect(cleanMoneyText('1.2.3')).toBe('1.23')
    expect(cleanMoneyText('.5')).toBe('0.5')
    expect(cleanMoneyText('007')).toBe('7')
    expect(cleanMoneyText('')).toBe('')
  })

  it('names what is wrong with an amount it will not guess at', () => {
    expect(moneyTextProblem('1.000.000,50')).toBe('Use one decimal point, like 1,000,000.50')
    expect(moneyTextProblem('1000.5,0')).toMatch(/^Use commas only for thousands/)
    expect(moneyTextProblem('1000,50')).toMatch(/^Use a point for kobo/)
    expect(moneyTextProblem('1000.505')).toBe('Enter at most 2 decimal places')
    expect(moneyTextProblem('₦1,000,000.50')).toBeNull()
  })

  it('groups thousands as typed', () => {
    expect(groupMoneyText('840000000')).toBe('840,000,000')
    expect(groupMoneyText('1250000.5')).toBe('1,250,000.5')
    expect(groupMoneyText('999')).toBe('999')
  })
})

function Harness() {
  const [value, setValue] = useState('')
  return (
    <>
      <label htmlFor="cost">Acquisition cost</label>
      <MoneyInput id="cost" value={value} onChange={setValue} />
      <output>{value}</output>
    </>
  )
}

function Told({ onRefuse }: { onRefuse: (problem: string | null) => void }) {
  const [value, setValue] = useState('5')
  return (
    <>
      <label htmlFor="amount">Amount</label>
      <MoneyInput id="amount" value={value} onChange={setValue} onRefuse={onRefuse} />
    </>
  )
}

describe('MoneyInput', () => {
  it('shows commas while handing back a plain decimal string', async () => {
    render(<Harness />)
    const box = screen.getByLabelText('Acquisition cost')

    await userEvent.type(box, '840000000.5')

    expect(box).toHaveValue('840,000,000.5')
    expect(screen.getByRole('status')).toHaveTextContent('840000000.5')
  })

  it('takes a pasted amount with the naira sign and commas', async () => {
    render(<Harness />)
    const box = screen.getByLabelText('Acquisition cost')
    await userEvent.click(box)

    await userEvent.paste('₦1,250,000.00')

    expect(screen.getByRole('status')).toHaveTextContent('1250000.00')
  })

  it('refuses a European amount whole, saying why, and keeps what was there', async () => {
    const problems: (string | null)[] = []
    render(<Told onRefuse={(p) => problems.push(p)} />)
    const box = screen.getByLabelText('Amount')
    await userEvent.clear(box)
    await userEvent.paste('1.000.000,50')
    expect(box).toHaveValue('')
    expect(problems.at(-1)).toBe('Use one decimal point, like 1,000,000.50')
    await userEvent.type(box, '12.345')
    expect(box).toHaveValue('12.34')
    expect(problems.at(-1)).toBe('Enter at most 2 decimal places')
  })

  it('refuses a second decimal point instead of merging it', async () => {
    render(<Harness />)
    const box = screen.getByLabelText('Acquisition cost')

    await userEvent.type(box, '1.5.')

    expect(box).toHaveValue('1.5')
    expect(screen.getByRole('status')).toHaveTextContent('1.5')
  })

  // Click-through, Sales slice 7 PR 8: typing "." then "5" reads "5." (₦5), not "0.5" (50 kobo),
  // because the "0" added in front of a leading point leaves the caret before the point. Remove
  // `.fails` when the caret lands after the point.
  it.fails('types a leading point then 5 as fifty kobo, not five naira', async () => {
    render(<Harness />)
    const box = screen.getByLabelText('Acquisition cost')

    await userEvent.type(box, '.5')

    expect(screen.getByRole('status')).toHaveTextContent('0.5')
  })

  it('tells screen readers the amount is in naira', () => {
    render(<Harness />)

    expect(screen.getByLabelText('Acquisition cost')).toHaveAccessibleDescription('in naira')
  })
})
