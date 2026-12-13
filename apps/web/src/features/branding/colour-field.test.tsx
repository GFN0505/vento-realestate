import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ColourField, DeepenedNote } from './colour-field'

const props = {
  id: 'primary',
  label: 'Primary colour',
  hint: 'The band on price sheets and letters.',
  fallback: '#1E2235',
  error: null,
  onBlur: () => {},
}

describe('the colour field', () => {
  it('shows the typed hex and gives the picker its own name', () => {
    render(<ColourField {...props} value="#14532D" onChange={() => {}} />)
    expect(screen.getByLabelText('Primary colour')).toHaveValue('#14532D')
    expect(screen.getByLabelText('Pick the primary colour')).toHaveValue('#14532d')
  })

  it('keeps the picker on the fallback while the hex is half typed', () => {
    render(<ColourField {...props} value="#14" onChange={() => {}} />)
    expect(screen.getByLabelText('Pick the primary colour')).toHaveValue('#1e2235')
  })

  it('passes what is typed straight through', async () => {
    const onChange = vi.fn()
    render(<ColourField {...props} value="" onChange={onChange} />)
    await userEvent.type(screen.getByLabelText('Primary colour'), '#')
    expect(onChange).toHaveBeenCalledWith('#')
  })

  it('links its error to the hex field', () => {
    render(
      <ColourField
        {...props}
        value="#GG0000"
        error="Pick a colour, or type one like #14532D"
        onChange={() => {}}
      />,
    )
    expect(screen.getByLabelText('Primary colour')).toHaveAccessibleDescription(
      'Pick a colour, or type one like #14532D',
    )
  })
})

describe('the deepened note', () => {
  it('says why and shows the chosen colour beside the one that prints', () => {
    render(<DeepenedNote chosen="#777777" used="#6B6B6B" />)
    expect(screen.getByRole('status')).toHaveTextContent(
      "We'll use a slightly deeper shade so text stays readable.",
    )
    expect(screen.getByText('#777777')).toBeVisible()
    expect(screen.getByText('#6B6B6B')).toBeVisible()
  })
})
