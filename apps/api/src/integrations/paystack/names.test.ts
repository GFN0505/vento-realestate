import { describe, expect, it } from 'vitest'
import { paystackCustomerOf, splitName } from './names'

// What Paystack is sent for a buyer (plan §2 rule 10, §9).

const contact = (
  o: Partial<{ name: string; email: string | null; phone: string | null }> = {},
) => ({
  id: '01900000-0000-7000-8000-000000000001',
  name: 'Adaeze Okonkwo',
  email: ' Adaeze.Okonkwo@Example.com ',
  phone: '0803 123 4567',
  ...o,
})

describe('the Paystack customer of a contact', () => {
  it('splits the name at its last space', () => {
    expect(splitName('Adaeze Okonkwo')).toEqual({ firstName: 'Adaeze', lastName: 'Okonkwo' })
    expect(splitName('  Adaeze   Chioma Okonkwo ')).toEqual({
      firstName: 'Adaeze Chioma',
      lastName: 'Okonkwo',
    })
    expect(splitName('Bankole Holdings Ltd')).toEqual({
      firstName: 'Bankole Holdings',
      lastName: 'Ltd',
    })
    expect(splitName('Cher')).toBeNull()
  })

  it('sends a lower-cased email, an international phone and the contact id only', () => {
    expect(paystackCustomerOf(contact())).toEqual({
      ok: true,
      customer: {
        email: 'adaeze.okonkwo@example.com',
        firstName: 'Adaeze',
        lastName: 'Okonkwo',
        phone: '+2348031234567',
        metadata: { vento_contact: '01900000-0000-7000-8000-000000000001' },
      },
    })
    expect(paystackCustomerOf(contact({ phone: '+44 7700 900123' }))).toMatchObject({
      ok: true,
      customer: { phone: '+447700900123' },
    })
  })

  it('names what is missing, email first', () => {
    expect(paystackCustomerOf(contact({ email: null, phone: null, name: 'Cher' }))).toEqual({
      ok: false,
      failure: 'missing_email',
    })
    expect(paystackCustomerOf(contact({ phone: null }))).toEqual({
      ok: false,
      failure: 'missing_phone',
    })
    expect(paystackCustomerOf(contact({ email: '  ' }))).toEqual({
      ok: false,
      failure: 'missing_email',
    })
    expect(paystackCustomerOf(contact({ name: 'Cher' }))).toEqual({
      ok: false,
      failure: 'name_incomplete',
    })
  })
})
