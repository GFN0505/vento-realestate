import {
  type Allocation,
  allocate,
  allocationDigest,
  Decimal,
  displayAmountNgn,
  FX_DATE_AFTER_RECEIVED_MESSAGE,
  type FxRateSource,
  moneyText,
  type RECORDABLE_METHODS,
  type ReceiptDraft,
  recordReceiptInput,
} from '@vento/shared'
import { type Issues, problemsOf } from '@/features/sales/form-parts'
import { holdReasonOf } from './aml-preview'
import { baseOf, fxOf } from './fx-base'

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
  /**
   * A foreign plan's rate in naira per unit, its source and date, and why it was changed from
   * the one carried over (kept in the receipt's note); null for naira.
   */
  fx: { rate: string; source: FxRateSource | ''; date: string; why: string } | null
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
  'seenInBank',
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
    // Finance's CBN rate for today first (Finance slice 7), else the last rate used.
    fx: foreign ? fxOf(baseOf(d.cbnRate, d.lastRate), today) : null,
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

/** Why the server will hold it for AML review (aml-preview.ts mirrors its checks), or null. */
export function holdOf(d: ReceiptDraft, v: RecordValues) {
  return holdReasonOf(d, {
    method: v.method,
    amount: amountOf(v),
    receivedOn: v.receivedOn,
    rate: v.fx ? v.fx.rate.trim() : null,
  })
}

/** "Record ₦29,750,000.00 receipt", "Record £12,600.00 (≈ ₦24,696,000) receipt", or the hold's. */
export function confirmLabel(d: ReceiptDraft, v: RecordValues): string {
  if (holdOf(d, v)) return 'Record and hold for review'
  const amount = amountOf(v)
  if (!amount) return 'Record receipt'
  const typed = moneyText(amount, d.currency)
  const ngn = d.currency === 'NGN' ? null : amountNgnOf(d, v)
  if (!ngn) return `Record ${typed} receipt`
  return `Record ${typed} (≈ ${moneyText(ngn, 'NGN').replace(/\.00$/, '')}) receipt`
}

type Parsed =
  | { ok: true; input: ReturnType<typeof recordReceiptInput.parse> }
  | { ok: false; problems: Record<string, string> }

/** Checked with the record's own schema, with the confirmed preview's digest and the sheet's key. */
export function parseRecord(
  d: ReceiptDraft,
  v: RecordValues,
  extra: {
    requestKey: string
    duplicateOf: string | null
    today: string
    /** B4: opened from a buyer's transfer notice, and whether its seen-in-bank tick is on. */
    notice?: { id: string; seen: boolean } | null
  },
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
    note: noteOf(v),
    fx: v.fx ? { rate: v.fx.rate, source: v.fx.source, date: v.fx.date } : null,
    expectedAllocation: preview ? allocationDigest(preview) : '-',
    duplicateOf: extra.duplicateOf,
    emailReceipt: v.emailReceipt && d.buyerEmail !== null,
    requestKey: extra.requestKey,
    transferNoticeId: extra.notice?.id ?? null,
    seenInBank: extra.notice?.seen ? true : null,
  })
  if (result.success) return { ok: true, input: result.data }
  const found = problemsOf(result.error as Issues)
  // Say what's needed in the person's words, not the schema's.
  if (found.amount) found.amount = 'Enter the amount received'
  if (found.collectionAccountId) found.collectionAccountId = 'Pick the account it came into'
  if (found.receivedOn) found.receivedOn = 'Pick the day it was received'
  if (found['fx.source']) found['fx.source'] = 'Pick where the rate came from'
  if (found['fx.date'] && found['fx.date'] !== FX_DATE_AFTER_RECEIVED_MESSAGE)
    found['fx.date'] = 'Pick the rate date'
  if (v.receivedOn > extra.today) found.receivedOn = 'Pick today or an earlier date.'
  return { ok: false, problems: found }
}

/** Whether anything was typed that leaving would lose. */
export function touched(v: RecordValues, start: RecordValues): boolean {
  // A sheet filled from a transfer notice starts with an amount: only a change counts.
  return (
    v.amount.trim() !== start.amount.trim() ||
    v.bankReference.trim() !== start.bankReference.trim() ||
    v.note.trim() !== '' ||
    v.method !== start.method ||
    v.receivedOn !== start.receivedOn ||
    v.fx?.rate !== start.fx?.rate
  )
}

/** The receipt's note, with why the rate was changed first when it was. */
export function noteOf(v: Pick<RecordValues, 'note' | 'fx'>): string {
  const why = v.fx?.why.trim()
  return [why ? `Rate: ${why}` : '', v.note.trim()].filter(Boolean).join(' · ')
}
