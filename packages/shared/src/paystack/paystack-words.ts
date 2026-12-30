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

/** CONFLICT `already_pending`: a connection for the company already waits for approval. */
export const PAYSTACK_ALREADY_WAITING_MESSAGE =
  'A connection for this company is already waiting for approval.'

/** BAD_REQUEST `notice_unconfirmed`: a sole owner connecting at once confirms the notice. */
export const PAYSTACK_NOTICE_UNCONFIRMED_MESSAGE =
  'Confirm that your buyers have been told about Paystack before you connect.'

/** 503 on the webhook: the address's only key is still waiting for approval. */
export const PAYSTACK_WEBHOOK_NOT_LIVE_MESSAGE = 'This connection is waiting for approval.'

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
  account_limit: {
    words:
      "Paystack's limit of virtual accounts for this business is reached. Ask Paystack support to raise it",
    fix: 'try_again',
  },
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

/** *Settles to* must be one of the company's live naira bank accounts (plan §2 rule 4). */
export const PAYSTACK_SETTLEMENT_UNAVAILABLE_MESSAGE =
  "Choose one of the company's naira bank accounts that is still in use."

export const PAYSTACK_NOT_LIVE_MESSAGE =
  "This company's Paystack connection isn't live any more. Refresh to see it."

/** The maker never approves their own connection (a sole owner aside: the engine's case). */
export const PAYSTACK_OWN_REQUEST_MESSAGE =
  'You asked to connect Paystack, so someone else approves it.'

/**
 * What the Owner confirms when approving (plan §13 Q1, NDPA 2023): buyers were told Paystack, the
 * company's processor, holds their name, email and phone for their own payment account.
 */
export const PAYSTACK_PROCESSOR_NOTICE =
  'Our buyers have been told their name, email and phone go to Paystack to give them their own payment account.'

/**
 * Said beside the processor notice wherever someone confirms it (the Owner's approval and the
 * only owner's own connect), so they know what Paystack then does with buyers' details.
 */
export const PAYSTACK_PROCESSOR_NOTE =
  "Paystack, the company's payment processor, then holds each buyer's name, email and phone to run their account."

/** "Connected Paystack for Victoria Gardens Dev. Ltd" (the toast once it goes live). */
export function paystackConnectedNotice(company: string): string {
  return `Connected Paystack for ${company}`
}

/** "Paystack disconnected for Victoria Gardens Dev. Ltd" */
export function paystackDisconnectedNotice(company: string): string {
  return `Paystack disconnected for ${company}`
}

/** "Settlement account changed to Wema Bank ··6789" */
export function settlementChangedNotice(label: string): string {
  return `Settlement account changed to ${label}`
}

/** The approval's line on whether buyers keep their accounts (decision 0087). */
export function sameAccountWords(same: boolean | null, buyersAffected: number): string {
  if (same === null) return 'First connection for this company'
  if (same) return 'Same Paystack account: buyers keep their accounts.'
  if (buyersAffected === 0) return 'A different Paystack account.'
  const who = buyersAffected === 1 ? "1 buyer's account" : `${buyersAffected} buyers' accounts`
  return `A different Paystack account: ${who} will be replaced. Letters already sent show the old numbers.`
}

/** "212 buyers will get their own account" */
export function buyersExpectedWords(n: number): string {
  return n === 1 ? '1 buyer will get their own account' : `${n} buyers will get their own account`
}

/** Try again with no failed buyer's account (CONFLICT `nothing_to_retry`). */
export const PAYSTACK_NOTHING_TO_RETRY_MESSAGE = "No buyer's account needs trying again."

/** The connection's flag when Paystack's account limit stops the runner (plan §12). */
export const PAYSTACK_ACCOUNT_LIMIT_FLAG_MESSAGE =
  "Paystack's limit of virtual accounts for this business is reached. Ask Paystack support to raise it, then Try again."

/**
 * Stored as Paystack's words when it answers with an account number another of the company's
 * buyers already has (the unique number index refuses it): fails that buyer, never the company.
 */
export const VIRTUAL_ACCOUNT_NUMBER_TAKEN_MESSAGE =
  'Paystack answered with an account number another buyer here already has.'

/** "Paystack refused 5 buyers' accounts in a row: <Paystack's words>" (the `refusing` flag). */
export function refusingFlagMessage(words: string): string {
  return `Paystack refused 5 buyers' accounts in a row: ${words}`.slice(0, 200)
}

// The buyer's own account on letters, statements, reminders and the new-schedule email
// (decision 0088; plan §13 Q1). Shown only while it can receive money.

/** The heading above the buyer's own account. */
export const VIRTUAL_ACCOUNT_HEADING = 'Your own account for payments'

export const VIRTUAL_ACCOUNT_MATCHED = 'Transfers to it are matched to you.'

/** Above the company's bank accounts when the buyer's own account leads. */
export const VIRTUAL_ACCOUNT_OR_PAY_TO = 'Or pay to'

/** The processor notice beside the account (plan §13 Q1, NDPA 2023). */
export const PAYSTACK_PROCESSOR_NOTICE_LINE =
  'Paystack, our payment processor, holds your name, email and phone to run this account.'

/** "Your own account for payments: Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO." */
export function virtualAccountLine(a: {
  bankName: string
  accountNumber: string
  accountName: string
}): string {
  return `${VIRTUAL_ACCOUNT_HEADING}: ${a.bankName} · ${a.accountNumber} · ${a.accountName}.`
}

/** The pay line of a reminder or email when the buyer has their own account. */
export function virtualPayLine(a: {
  bankName: string
  accountNumber: string
  accountName: string
}): string {
  return `${virtualAccountLine(a)} ${VIRTUAL_ACCOUNT_MATCHED}`
}
