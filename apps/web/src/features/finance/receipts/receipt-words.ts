import {
  type Currency,
  dueDateText,
  HOLD_REASON_LABELS,
  INSTALMENT_STATUS_LABELS,
  moneyText,
  RECEIPT_METHOD_LABELS,
  RECORDED_BY_PAYSTACK,
  REVERSAL_REASON_LABELS,
  type ReceiptDetail,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { rateWords } from '@/features/subscriptions/subscription-words'
import { channelText } from '../paystack-channel'

/** "RCT-0031 · ₦29,750,000.00". */
export function receiptTitle(r: Pick<ReceiptDetail, 'number' | 'amount' | 'currency'>): string {
  return `${r.number} · ${moneyText(r.amount, r.currency)}`
}

/**
 * "Received 12 Dec 2026 · Bank transfer · Wema Bank ··6789 · ref FT26346XY", or for Paystack's
 * own (Finance slice 12) "Received 30 Dec 2026 · From Paystack · Card" (its reference is in the
 * facts, whole, with Copy).
 */
export function receivedLine(r: ReceiptDetail): string {
  if (r.paystack) {
    return [
      `Received ${dueDateText(r.receivedOn)}`,
      `From ${RECORDED_BY_PAYSTACK}`,
      channelText(r.paystack.channel),
    ].join(' · ')
  }
  const parts = [`Received ${dueDateText(r.receivedOn)}`, RECEIPT_METHOD_LABELS[r.method]]
  if (r.account.bankName) parts.push(`${r.account.bankName} ${r.account.accountTail}`.trim())
  if (r.bankReference) parts.push(`ref ${r.bankReference}`)
  return parts.join(' · ')
}

/**
 * Finance slice 13 (plan §7): a Paystack receipt dated later than Paystack was paid (a locked
 * month, the books' start), or matched from the queue, says so under the header line: "Paid 28
 * Oct 2026 through Paystack · Matched from Unmatched money in by Aisha Bello". Null otherwise.
 */
export function paystackLine(r: Pick<ReceiptDetail, 'paystack' | 'receivedOn'>): string | null {
  const p = r.paystack
  if (!p) return null
  const parts: string[] = []
  if (p.paidOn !== r.receivedOn) parts.push(`Paid ${dueDateText(p.paidOn)} through Paystack`)
  if (p.matchedBy) parts.push(`Matched from Unmatched money in by ${p.matchedBy}`)
  return parts.length ? parts.join(' · ') : null
}

/** "≈ ₦24,696,000.00 at ₦1,960/£ · CBN · 7 Dec 2026", or null for naira. */
export function fxLine(r: Pick<ReceiptDetail, 'currency' | 'amountNgn' | 'fx'>): string | null {
  if (r.currency === 'NGN' || !r.fx) return null
  return `≈ ${moneyText(r.amountNgn, 'NGN')} at ${rateWords(r.currency, r.fx)}`
}

/** "Deposit · paid", with the row's status after this receipt. */
export function appliedStatus(status: keyof typeof INSTALMENT_STATUS_LABELS): string {
  return INSTALMENT_STATUS_LABELS[status]
}

/** "Reversed on 9 Jan 2027 · approved by Aisha Bello". */
export function reversedLine(reversal: NonNullable<ReceiptDetail['reversal']>): string {
  const by = reversal.approvedBy.length ? ` · approved by ${reversal.approvedBy.join(', ')}` : ''
  return `Reversed on ${formatDate(reversal.reversedAt)}${by}`
}

export function reversalReason(reversal: NonNullable<ReceiptDetail['reversal']>): string {
  return `${REVERSAL_REASON_LABELS[reversal.reason]} · “${reversal.note}”`
}

/** "Cash at or above the limit"; once cleared "Cleared by Ngozi Adeyemi on 13 Dec 2026". */
export function heldLine(held: NonNullable<ReceiptDetail['held']>): string {
  if (!held.clearedAt) return HOLD_REASON_LABELS[held.reason]
  const by = held.clearedByName ? ` by ${held.clearedByName}` : ''
  return `Cleared${by} on ${formatDate(held.clearedAt)}`
}

/** "Kelechi" for "Kelechi Nwosu": the buyer's balance line speaks of them by first name. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

/** "The ₦29,750,000.00 comes off Adaeze's balance. Nothing is deleted." */
export function reverseConsequence(amount: string, currency: Currency, buyerName: string): string {
  return `This comes off what ${firstName(buyerName)} has paid: ${moneyText(amount, currency)}. Nothing is deleted.`
}

/** "Paystack" or the person who recorded it (Finance slice 12, decision 0089). */
export function recorderName(r: Pick<ReceiptDetail, 'recordedBy'>): string {
  return r.recordedBy === 'paystack' ? RECORDED_BY_PAYSTACK : r.recordedBy.name
}
