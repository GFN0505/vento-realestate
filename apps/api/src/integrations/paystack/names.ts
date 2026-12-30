import { phoneKey } from '@vento/shared'
import type { NewCustomer } from './gateway'

// What Paystack is sent for a buyer's virtual account (plan §2 rule 10; decision 0088). Paystack
// needs a first name, last name, email and phone; a contact has one name, so the split is
// ours: the first name is everything up to the last space, the last name the rest. A company
// buyer is split the same way ("Bankole Holdings" / "Ltd"); whether Paystack needs anything else
// for a company is unverified. Never a BVN, an ID number or an address.

export type CustomerFailure = 'missing_email' | 'missing_phone' | 'name_incomplete'

export type CustomerOf =
  | { ok: true; customer: NewCustomer }
  | { ok: false; failure: CustomerFailure }

type Contact = { id: string; name: string; email: string | null; phone: string | null }

/** "Adaeze Chioma Okonkwo" → first "Adaeze Chioma", last "Okonkwo"; one word: null. */
export function splitName(name: string): { firstName: string; lastName: string } | null {
  const clean = name.trim().replace(/\s+/g, ' ')
  const at = clean.lastIndexOf(' ')
  if (at <= 0) return null
  return { firstName: clean.slice(0, at), lastName: clean.slice(at + 1) }
}

/** The payload for `POST /customer`, or why the contact can't have one yet (fixed on the contact). */
export function paystackCustomerOf(contact: Contact): CustomerOf {
  const email = contact.email?.trim().toLowerCase()
  if (!email) return { ok: false, failure: 'missing_email' }
  const digits = phoneKey(contact.phone)
  if (!digits) return { ok: false, failure: 'missing_phone' }
  const names = splitName(contact.name)
  if (!names) return { ok: false, failure: 'name_incomplete' }
  return {
    ok: true,
    customer: { email, ...names, phone: `+${digits}`, metadata: { vento_contact: contact.id } },
  }
}
