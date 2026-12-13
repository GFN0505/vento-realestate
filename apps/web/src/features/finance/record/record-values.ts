import {
  type Allocation,
  allocate,
  allocationDigest,
  Decimal,
  displayAmountNgn,
  type FxRateSource,
  moneyText,
  type RECORDABLE_METHODS,
  type ReceiptDraft,
  recordReceiptInput,
} from '@vento/shared'
import { type Issues, problemsOf } from '@/features/sales/form-parts'

/*
 * The Record receipt sheet's values and what they mean (payments plan §8). The allocation preview
 * is the shared `allocate` over the server's draft rows; the server works it out again under the
 * subscription's lock and refuses a different digest, so the browser never decides where money
 * goes, only shows it. Money is a decimal string throughout.
 */

export type RecordableMethod = (typeof RECORDABLE_METHODS)[number]

export type RecordValues = {
  /** As MoneyInput hands it back: digits and one point, '' for none. */
  amount: string
  receivedOn: string
  method: RecordableMethod
  collectionAccountId: string
  bankReference: string
  note: string
  /** A foreign plan's rate in naira per unit, its source and date; null for naira. */
  fx: { rate: string; source: FxRateSource | ''; date: string } | null
  emailReceipt: boolean
}

export const RECORD_FIELDS = [
  'amount',
  'receivedOn',
  'method',
  'collectionAccountId',
  'bankReference',
  'fx.rate',
  'fx.source',
  'fx.date',
  'note',
] as const

const recordable = (m: string): m is RecordableMethod => m !== 'card'

export function startValues(d: ReceiptDraft, today: string, accountId: string): RecordValues {
  const foreign = d.currency !== 'NGN'
  return {
    amount: '',
    receivedOn: today,
    method: recordable(d.defaultMethod) ? d.defaultMethod : 'bank_transfer',
    collectionAccountId: accountId,
    bankReference: '',
    note: '',
    fx: foreign
      ? {
          rate: d.lastRate ? new Decimal(d.lastRate.rate).toString() : '',
          source: d.lastRate?.source ?? '',
          date: d.lastRate?.date ?? today,
        }
      : null,
    emailReceipt: d.buyerEmail !== null,
  }
}

/** A typed amount above zero, as the API takes it ("29750000.00"); null otherwise. */
export function amountOf(v: Pick<RecordValues, 'amount'>): string | null {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(v.amount.trim())) return null
  const value = new Decimal(v.amount)
  return value.gt(0) ? value.toFixed(2) : null
}

/** The preview: the server's rows, the typed amount, oldest due first. Null until there's an amount. */
export function previewOf(d: ReceiptDraft, v: Pick<RecordValues, 'amount'>): Allocation | null {
  const amount = amountOf(v)
  if (!amount) return null
  return allocate(
    d.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      position: r.position,
      label: r.label,
      dueOn: r.dueOn,
      amount: r.amount,
      paid: r.paid,
      voided: r.status === 'void',
    })),
    amount,
  )
}

/** The naira equivalent at the typed rate, as the server rounds it; null for naira or no rate. */
export function amountNgnOf(d: ReceiptDraft, v: RecordValues): string | null {
  const amount = amountOf(v)
  if (!amount) return null
  if (d.currency === 'NGN') return amount
  const rate = v.fx?.rate.trim() ?? ''
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(rate) || new Decimal(rate).lte(0)) return null
  return displayAmountNgn(amount, rate)
}

/**
 * Cash at or above the buyer's limit (or any cash on a day with no rule) is held for AML review.
 * The server also holds same-day cash adding up to the limit and a far-off rate; it says so after.
 */
export function holdLikely(d: ReceiptDraft, v: RecordValues): boolean {
  if (v.method !== 'cash' || !amountOf(v)) return false
  if (!d.cashRule) return true
  const ngn = amountNgnOf(d, v)
  return ngn !== null && new Decimal(ngn).gte(d.cashRule.limitNgn)
}

/** "Record ₦29,750,000.00 receipt", "Record £12,600.00 (≈ ₦24,696,000) receipt", or the hold's. */
export function confirmLabel(d: ReceiptDraft, v: RecordValues): string {
  if (holdLikely(d, v)) return 'Record and hold for review'
  const amount = amountOf(v)
  if (!amount) return 'Record receipt'
  const typed = moneyText(amount, d.currency)
  const ngn = d.currency === 'NGN' ? null : amountNgnOf(d, v)
  if (!ngn) return `Record ${typed} receipt`
  return `Record ${typed} (≈ ${moneyText(ngn, 'NGN').replace(/\.00$/, '')}) receipt`
}

/** "Cash of ₦5,000,000 or more is held for AML review. It counts on Kelechi's balance now; …". */
export function amlNotice(d: ReceiptDraft): string {
  const first = d.subscription.buyerName.trim().split(/\s+/)[0] ?? d.subscription.buyerName
  const limit = d.cashRule
    ? `Cash of ${moneyText(d.cashRule.limitNgn, 'NGN').replace(/\.00$/, '')} or more`
    : 'Every cash receipt'
  return `${limit} is held for AML review. It counts on ${first}'s balance now; the receipt goes out once someone else clears it.`
}

type Parsed =
  | { ok: true; input: ReturnType<typeof recordReceiptInput.parse> }
  | { ok: false; problems: Record<string, string> }

/** Checked with the record's own schema, with the confirmed preview's digest and the sheet's key. */
export function parseRecord(
  d: ReceiptDraft,
  v: RecordValues,
  extra: { requestKey: string; duplicateOf: string | null; today: string },
): Parsed {
  const preview = previewOf(d, v)
  const result = recordReceiptInput.safeParse({
    subscriptionId: d.subscription.id,
    amount: v.amount.trim() === '' ? '' : v.amount,
    currency: d.currency,
    receivedOn: v.receivedOn,
    method: v.method,
    collectionAccountId: v.collectionAccountId,
    bankReference: v.bankReference,
    note: v.note,
    fx: v.fx ? { rate: v.fx.rate, source: v.fx.source, date: v.fx.date } : null,
    expectedAllocation: preview ? allocationDigest(preview) : '-',
    duplicateOf: extra.duplicateOf,
    emailReceipt: v.emailReceipt && d.buyerEmail !== null,
    requestKey: extra.requestKey,
  })
  if (result.success) return { ok: true, input: result.data }
  const found = problemsOf(result.error as Issues)
  // Say what's needed in the person's words, not the schema's.
  if (found.amount) found.amount = 'Enter the amount received'
  if (found.collectionAccountId) found.collectionAccountId = 'Pick the account it came into'
  if (found.receivedOn) found.receivedOn = 'Pick the day it was received'
  if (found['fx.source']) found['fx.source'] = 'Pick where the rate came from'
  if (found['fx.date']) found['fx.date'] = 'Pick the rate date'
  if (v.receivedOn > extra.today) found.receivedOn = 'Pick today or an earlier date.'
  return { ok: false, problems: found }
}

/** Whether anything was typed that leaving would lose. */
export function touched(v: RecordValues, start: RecordValues): boolean {
  return (
    v.amount.trim() !== '' ||
    v.bankReference.trim() !== '' ||
    v.note.trim() !== '' ||
    v.method !== start.method ||
    v.receivedOn !== start.receivedOn ||
    v.fx?.rate !== start.fx?.rate
  )
}
