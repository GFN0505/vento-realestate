import { Decimal, lagosTodayIso, type UnmatchedReason } from '@vento/shared'
import type { VerifiedTransaction } from '@/integrations/paystack/gateway'
import { fromKobo } from '@/integrations/paystack/money'

// What Verify's answer means (Finance slice 12 plan §2 rules 2, 4 and 5, owner Q1). Pure: the
// database matching (which account, which sale) comes after, in settle.ts. The verified result
// settles only when Paystack says `success` for this reference in the event's mode; anything
// else is ignored with Paystack's own status as the reason. A currency other than naira, or an
// amount or customer that differs from what Paystack signed, goes to the queue whatever matches.

/** What the signed webhook body said: compared with Verify's answer. */
export type Signed = { amountKobo: string | null; customerCode: string | null }

export type Facts = {
  paystackId: string
  reference: string
  channel: string
  /** What the buyer is credited (Q1): what they meant to pay, never Paystack's passed-on charge. */
  amount: string
  /** What Paystack charged when it differs from `amount` (charges passed on); else null. */
  charged: string | null
  fees: string | null
  currency: string
  paidAt: Date
  /** The Lagos day of `paidAt`: the receipt's date. */
  receivedOn: string
  customerCode: string | null
  receiverAccountNumber: string | null
  payer: string | null
  narration: string | null
  /** Whether the money came through one of our checkouts, by our own reference. */
  checkout: CheckoutClaim
  /** A virtual-account transfer: Paystack names the channel `dedicated_nuban`. */
  transfer: boolean
}

/**
 * A checkout is found by OUR reference (`vnt-<checkout id>`, set by Initialize), never by what
 * the metadata says (owner-approved plan change, 30 Dec 2026): `metadata.vento_checkout` is only a
 * cross-check. `none`: not our reference and no metadata claim; `checkout`: our reference, the
 * metadata absent or agreeing; `conflict`: the two disagree, or metadata claims a checkout on a
 * reference that isn't ours. PR 2 looks the id up in the company's own paystack_checkouts.
 */
export type CheckoutClaim =
  | { kind: 'none' }
  | { kind: 'checkout'; id: string }
  | { kind: 'conflict' }

const OURS = /^vnt-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

export function checkoutClaim(reference: string, metadata: unknown): CheckoutClaim {
  const ours = OURS.exec(reference)?.[1]?.toLowerCase() ?? null
  const claimed = metadata === undefined || metadata === null || metadata === '' ? null : metadata
  if (!ours) return claimed === null ? { kind: 'none' } : { kind: 'conflict' }
  if (claimed === null) return { kind: 'checkout', id: ours }
  return typeof claimed === 'string' && claimed.toLowerCase() === ours
    ? { kind: 'checkout', id: ours }
    : { kind: 'conflict' }
}

export type Classified =
  | { kind: 'ignore'; why: string }
  | { kind: 'queue'; reason: UnmatchedReason; facts: Facts }
  | { kind: 'match'; facts: Facts }

export type ClassifyInput = {
  verified: VerifiedTransaction
  reference: string
  mode: 'test' | 'live'
  /** `PAYSTACK_LIVE_KEYS=on`: test money never reaches the books (rule 4). */
  liveKeys: boolean
  signed: Signed | null
}

const cut = (s: string | null, n: number) => (s ? s.slice(0, n) : null)

/** Q1: credited what was asked when Paystack added its charge on top; else the whole amount. */
function credited(v: VerifiedTransaction): { amount: string; charged: string | null } {
  const charged = fromKobo(v.amountKobo)
  const asked = v.requestedAmountKobo ? fromKobo(v.requestedAmountKobo) : null
  if (asked && new Decimal(asked).gt(0) && new Decimal(asked).lt(charged)) {
    return { amount: asked, charged }
  }
  return { amount: charged, charged: null }
}

function factsOf(v: VerifiedTransaction, paidAt: Date): Facts {
  const raw: unknown = v.metadata?.vento_checkout
  const { amount, charged } = credited(v)
  return {
    paystackId: v.id,
    reference: v.reference,
    channel: v.channel.slice(0, 40) || 'unknown',
    amount,
    charged,
    fees: v.feesKobo ? fromKobo(v.feesKobo) : null,
    currency: v.currency,
    paidAt,
    receivedOn: lagosTodayIso(paidAt),
    customerCode: v.customerCode,
    receiverAccountNumber: v.receiverAccountNumber,
    payer: cut(v.senderName, 120),
    narration: cut(v.narration, 200),
    checkout: checkoutClaim(v.reference, raw),
    transfer: v.channel === 'dedicated_nuban',
  }
}

export function classify(input: ClassifyInput): Classified {
  const v = input.verified
  if (v.reference !== input.reference) return { kind: 'ignore', why: 'reference_differs' }
  if (v.status !== 'success') return { kind: 'ignore', why: v.status.slice(0, 40) || 'unknown' }
  if (v.domain !== input.mode) return { kind: 'ignore', why: 'mode_differs' }
  if (input.liveKeys && v.domain === 'test') return { kind: 'ignore', why: 'test_payment' }
  if (!v.paidAt || Number.isNaN(Date.parse(v.paidAt))) return { kind: 'ignore', why: 'not_paid' }
  if (new Decimal(v.amountKobo).lte(0)) return { kind: 'ignore', why: 'nothing_paid' }
  const facts = factsOf(v, new Date(v.paidAt))
  if (facts.currency !== 'NGN') return { kind: 'queue', reason: 'currency_not_ngn', facts }
  const s = input.signed
  const differs =
    s !== null &&
    ((s.amountKobo !== null && s.amountKobo !== v.amountKobo) ||
      (s.customerCode !== null && v.customerCode !== null && s.customerCode !== v.customerCode))
  if (differs) return { kind: 'queue', reason: 'amount_differs', facts }
  return { kind: 'match', facts }
}
