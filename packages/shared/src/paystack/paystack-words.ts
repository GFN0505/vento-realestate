import type { VirtualAccountFailure } from './paystack-schema'

// Finance slice 11 (plan §2, §7): the words the Integrations page, the connect sheet, the
// buyers' accounts panel and the API's refusals share. "Company", never "entity" (decision 0018).

export const PAYSTACK_KEY_REJECTED_MESSAGE =
  "Paystack didn't accept this key. Copy it again from Paystack → Settings → API Keys & Webhooks."

export const PAYSTACK_UNAVAILABLE_MESSAGE = "Paystack didn't answer. Try again in a minute."

export const PAYSTACK_LIVE_KEYS_OFF_MESSAGE =
  'This copy of Vento Real Estate takes Paystack test keys only.'

export const PAYSTACK_DVA_UNAVAILABLE_MESSAGE =
  "Paystack hasn't turned on dedicated virtual accounts for this business. Card payment links will still work once they arrive."

export const PAYSTACK_OVER_LIMIT_MESSAGE =
  'Paystack allows 1,000 virtual accounts per business unless you ask them for more. Ask Paystack support before connecting.'

export const PAYSTACK_NOT_PENDING_MESSAGE =
  'This connection was already decided. Refresh to see it.'

export const PAYSTACK_STALE_MESSAGE = 'This connection changed after it was asked. Test it again.'

export const GATEWAY_ACCOUNT_MESSAGE = "Paystack keeps this account up to date. It can't be edited."

export const PAYSTACK_LOCAL_WEBHOOK_MESSAGE = "Paystack can't reach a local address."

/** Paystack's documented default per business ("By default, you can generate up to 1000"). */
export const PAYSTACK_DEFAULT_DVA_LIMIT = 1000

/** "This key is already connected for Vento Homes Ltd. Each company connects its own …" */
export function keyInUseMessage(otherCompany: string, sameCompany: boolean): string {
  return sameCompany
    ? `This key is already connected for ${otherCompany}.`
    : `This key is already connected for ${otherCompany}. Each company connects its own Paystack account.`
}

/** "Live key ••••a91c works." */
export function keyWorksMessage(mode: 'test' | 'live', last4: string): string {
  return `${mode === 'live' ? 'Live' : 'Test'} key ••••${last4} works.`
}

/** "Paystack refused the key on 3 Jan 2027. Change keys." */
export function keyRefusedFlagMessage(day: string): string {
  return `Paystack refused the key on ${day}. Change keys.`
}

/** Each failure's words, and the fix the panel offers beside them (plan §7). */
export const VIRTUAL_ACCOUNT_FAILURE_WORDS: Record<
  VirtualAccountFailure,
  { words: string; fix: 'add_email' | 'add_phone' | 'edit_contact' | 'try_again' }
> = {
  missing_email: { words: 'No email address', fix: 'add_email' },
  missing_phone: { words: 'No phone number', fix: 'add_phone' },
  name_incomplete: { words: "Add the buyer's full name", fix: 'edit_contact' },
  shared_customer: {
    words: "Shares an email with another buyer, so Paystack can't tell them apart",
    fix: 'edit_contact',
  },
  provider_refused: { words: 'Paystack refused', fix: 'try_again' },
  provider_error: { words: "Paystack didn't answer after several tries", fix: 'try_again' },
}

/** "Chidi Eze still has no phone number." (Try again on a reason that still holds.) */
export function stillMissingMessage(name: string, failure: VirtualAccountFailure): string | null {
  switch (failure) {
    case 'missing_email':
      return `${name} still has no email address.`
    case 'missing_phone':
      return `${name} still has no phone number.`
    case 'name_incomplete':
      return `${name} still has only one name. Add the buyer's full name.`
    default:
      return null
  }
}
