import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { IdNumberField } from './id-number-field'

function Harness({
  masked,
  onTyped = vi.fn(),
}: {
  masked: string | null
  onTyped?: (t: boolean) => void
}) {
  const [replacing, setReplacing] = useState(masked === null)
  const ref = useRef<HTMLInputElement>(null)
  return (
    <IdNumberField
      id="k"
      idType="nin"
      masked={masked}
      replacing={replacing}
      onReplace={setReplacing}
      inputRef={ref}
      onTyped={onTyped}
      onBlur={() => {}}
      error={undefined}
    />
  )
}

describe('IdNumberField', () => {
  it('shows a saved number only as its mask, with Replace number', async () => {
    render(<Harness masked="•••••3921" />)
    expect(screen.getByText('•••••3921')).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Replace number' }))
    expect(screen.getByLabelText('ID number')).toHaveValue('')
    expect(screen.getByLabelText('ID number')).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Keep •••••3921' }))
    expect(screen.getByText('•••••3921')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Replace number' })).toHaveFocus()
  })

  it('asks browsers and password managers not to keep what is typed, and reports only that something was', async () => {
    const onTyped = vi.fn()
    render(<Harness masked={null} onTyped={onTyped} />)
    const input = screen.getByLabelText('ID number')
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect(input).toHaveAttribute('spellcheck', 'false')
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(input).toHaveAttribute('data-1p-ignore')
    await userEvent.type(input, '000')
    expect(onTyped).toHaveBeenLastCalledWith(true)
    expect(onTyped.mock.calls.flat().every((v) => typeof v === 'boolean')).toBe(true)
  })
})
