import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { phoneOf } from './buyer-values'
import { PhoneField } from './phone-field'

function Harness() {
  const [f, setF] = useState({ phoneCountry: 'NG', phoneNational: '' })
  return (
    <>
      <PhoneField
        id="b"
        {...f}
        onChange={(patch) => setF((x) => ({ ...x, ...patch }))}
        onBlur={() => {}}
        error={undefined}
      />
      <output aria-label="Sent">{phoneOf(f)}</output>
    </>
  )
}

describe('PhoneField', () => {
  it('joins the country code and the national number into E.164', async () => {
    render(<Harness />)
    await userEvent.type(screen.getByLabelText('Phone (WhatsApp)'), '0803 412 7781')
    expect(screen.getByLabelText('Sent')).toHaveTextContent('+2348034127781')
    await userEvent.selectOptions(screen.getByLabelText('Country code'), 'GB')
    await userEvent.clear(screen.getByLabelText('Phone (WhatsApp)'))
    await userEvent.type(screen.getByLabelText('Phone (WhatsApp)'), '07911 123456')
    expect(screen.getByLabelText('Sent')).toHaveTextContent('+447911123456')
  })

  it('moves a pasted country code into the picker when the field is left', async () => {
    render(<Harness />)
    const input = screen.getByLabelText('Phone (WhatsApp)')
    await userEvent.click(input)
    await userEvent.paste('+44 7911 123456')
    await userEvent.tab()
    expect(screen.getByLabelText('Country code')).toHaveValue('GB')
    expect(input).toHaveValue('7911123456')
    expect(screen.getByLabelText('Sent')).toHaveTextContent('+447911123456')
  })
})
