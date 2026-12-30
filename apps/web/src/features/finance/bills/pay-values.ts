import {
  BILL_DATE_IN_FUTURE_MESSAGE,
  type BillPayPreviewInput,
  type BillPayStart,
  Decimal,
  overOutstandingMessage,
  type PayBillInput,
  type PayRefusal,
  paidBeforeBillMessage,
  SETTLE_ZERO_MESSAGE,
} from '@vento/shared'

/*
 * Record payment's values and checks (Finance slice 9 plan §2 rules 3–6), in the server's words,
 * before the server checks them all again. The sheet never works WHT out: `payPreview` does.
 * No zod here, so the sheet's chunk stays light.
 */

export type PayValues = {
  settle: string
  paidOn: string
  collectionAccountId: string
  bankReference: string
  note: string
}

/** Field order, for focusing the first problem. */
export const PAY_FIELDS = [
  'settle',
  'paidOn',
  'collectionAccountId',
  'bankReference',
  'note',
] as const
export type PayField = (typeof PAY_FIELDS)[number]
export type PayProblems = Partial<Record<PayField, string>>

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** All that's left, paid today, from the remembered (or only) account. */
export function payStartValues(start: BillPayStart, accountId: string): PayValues {
  return {
    settle: start.outstanding,
    paidOn: start.today,
    collectionAccountId: accountId,
    bankReference: '',
    note: '',
  }
}

/** Anything typed or changed: closing asks first. */
export function payTouched(v: PayValues, start: PayValues): boolean {
  return (
    v.settle !== start.settle ||
    v.paidOn !== start.paidOn ||
    v.bankReference.trim() !== '' ||
    v.note.trim() !== ''
  )
}

/** The amount's own problem (rule 3), or null. */
export function settleProblem(start: BillPayStart, settle: string): string | null {
  const s = settle.trim()
  if (!AMOUNT.test(s) || new Decimal(s).lte(0)) return SETTLE_ZERO_MESSAGE
  if (new Decimal(s).gt(start.outstanding)) {
    return overOutstandingMessage(start.outstanding, start.number)
  }
  return null
}

/** The day's own problem (rule 4) the sheet can tell alone; a closed month is the server's. */
export function paidOnProblem(start: BillPayStart, paidOn: string): string | null {
  if (!DAY.test(paidOn)) return 'Pick the day the bank paid it.'
  if (paidOn > start.today) return BILL_DATE_IN_FUTURE_MESSAGE
  if (paidOn < start.billDate) return paidBeforeBillMessage(start.billDate, start.number)
  return null
}

/** What `payPreview` is asked for, or null while the amount or day can't be read. */
export function previewInputOf(start: BillPayStart, v: PayValues): BillPayPreviewInput | null {
  if (settleProblem(start, v.settle) || paidOnProblem(start, v.paidOn)) return null
  return {
    billId: start.billId,
    version: start.version,
    settle: new Decimal(v.settle.trim()).toFixed(2),
    paidOn: v.paidOn,
  }
}

type Parsed = { ok: true; input: PayBillInput } | { ok: false; problems: PayProblems }

/** The payment as `pay` takes it, or each field's problem. */
export function parsePay(start: BillPayStart, v: PayValues, requestKey: string): Parsed {
  const problems: PayProblems = {}
  const settle = settleProblem(start, v.settle)
  if (settle) problems.settle = settle
  const day = paidOnProblem(start, v.paidOn)
  if (day) problems.paidOn = day
  if (!start.accounts.some((a) => a.id === v.collectionAccountId)) {
    problems.collectionAccountId = 'Pick the account it was paid from.'
  }
  const reference = v.bankReference.trim()
  if (reference.length > 60) problems.bankReference = 'Use 60 characters or fewer.'
  const note = v.note.trim()
  if (note.length > 300) problems.note = 'Use 300 characters or fewer.'
  if (Object.keys(problems).length > 0) return { ok: false, problems }
  return {
    ok: true,
    input: {
      billId: start.billId,
      version: start.version,
      requestKey,
      settle: new Decimal(v.settle.trim()).toFixed(2),
      paidOn: v.paidOn,
      collectionAccountId: v.collectionAccountId,
      ...(reference && { bankReference: reference }),
      ...(note && { note }),
    },
  }
}

type PayReason = PayRefusal['reason']

/** Refusals (from the preview or `pay`) said at one field rather than in the WHT block. */
export const PAY_REASON_FIELDS: Readonly<Partial<Record<PayReason, PayField>>> = {
  over_outstanding: 'settle',
  date_in_future: 'paidOn',
  paid_before_bill: 'paidOn',
  books_locked: 'paidOn',
  books_before_start: 'paidOn',
  account_unavailable: 'collectionAccountId',
}

/**
 * Refusals that mean the bill or its company moved on since the sheet opened: the sheet reads
 * the bill and `payStart` again, so its figures, version and blocked words are the latest.
 */
export const BILL_CHANGED_REASONS: ReadonlySet<string> = new Set<PayReason>([
  'stale',
  'over_outstanding',
  'void_pending',
  'bill_not_payable',
  'bill_void',
  'books_not_started',
  'account_unavailable',
])

/** The field a refusal (by its reason, from the preview or an error) is said under, if any. */
export function fieldOfReason(reason: string | null | undefined): PayField | undefined {
  if (!reason || !Object.hasOwn(PAY_REASON_FIELDS, reason)) return undefined
  return PAY_REASON_FIELDS[reason as PayReason]
}
