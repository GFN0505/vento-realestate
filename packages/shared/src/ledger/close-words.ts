import { Decimal } from '../common/decimal'
import { dueDateText, moneyText } from '../payments/words'
import { type CloseCheckKey, type MonthSpan, monthLabel, monthName, monthsText } from './month-lock'

// The close checklist's words (Finance slice 6 plan §5 "Checklist", owner Q5): one title per
// check, and a detail that says what was found as at the span's last day. The API builds each
// item with these; the web shows them as they come.

const naira = (amount: string | Decimal) => moneyText(amount, 'NGN')
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const CLOSE_CHECK_TITLES: Record<CloseCheckKey, string> = {
  aml_holds: 'Money held for AML review',
  suspense: 'Suspense',
  buyer_money: 'Buyer money held',
  refunds_payable: 'Refunds payable',
  goods_not_billed: 'Goods received not billed',
  construction_cost: 'Construction cost',
  opening_equity: 'Opening balance equity',
  between_companies: 'Between companies',
  revaluation: 'Revaluation',
  trade_payables: 'Trade payables',
  goods_unbilled: 'Goods received over 60 days ago',
  wht_to_remit: 'WHT ready to remit',
  wht_payable: 'WHT payable',
  unmatched_open: 'Unmatched money in',
  paystack_clearing: 'Paystack clearing',
  bank_statements: 'Bank statements',
}

/** (Finance slice 10) WHT ready to remit's title once a period is past its due date. */
export const WHT_OVERDUE_TITLE = 'WHT overdue'

/** "2 receipts held for AML review · ₦14,000,000.00", or that nothing in the months is held. */
export function amlHoldsText(span: MonthSpan, count: number, amount: string): string {
  if (count === 0) return `Nothing received in ${monthsText(span)} is held.`
  return `${plural(count, 'receipt', 'receipts')} held for AML review · ${naira(amount)}`
}

/** A balance that should be nil: "₦250,000.00 on suspense at 30 Nov 2026". */
export function suspenseText(through: string, balance: string): string {
  if (new Decimal(balance).isZero()) return `Nothing on suspense at ${dueDateText(through)}.`
  return `${naira(balance)} on suspense at ${dueDateText(through)}`
}

/** "₦12,000,000.00 still on opening balance equity". */
export function openingEquityText(balance: string): string {
  if (new Decimal(balance).isZero()) return 'Nothing left on opening balance equity.'
  return `${naira(balance)} still on opening balance equity`
}

const CONTROL_WORDS = {
  buyer_money: { one: 'sale', many: 'sales', against: "payments' record" },
  refunds_payable: { one: 'refund', many: 'refunds', against: "what's still due" },
  goods_not_billed: {
    one: 'vendor and project',
    many: 'vendors and projects',
    against: 'their deliveries',
  },
  construction_cost: { one: 'project', many: 'projects', against: "Projects' actual cost" },
} as const
export type ControlCheckKey = keyof typeof CONTROL_WORDS

/**
 * A control account against its records: "3 sales differ from payments' record · ₦250,000.00"
 * (the total of the differences, each counted however it leans), or that every one agrees.
 */
export function controlText(
  key: ControlCheckKey,
  through: string,
  differing: number,
  total: string,
): string {
  const w = CONTROL_WORDS[key]
  if (differing === 0) {
    return `The ledger agrees with ${w.against} for every ${w.one} at ${dueDateText(through)}.`
  }
  const verb = differing === 1 ? 'differs' : 'differ'
  return `${plural(differing, w.one, w.many)} ${verb} from ${w.against} · ${naira(total)}`
}

/** Between companies: pairs that differ, lines naming no company, pairs with a hidden side. */
export function betweenText(
  through: string,
  o: {
    pairs: number
    differing: number
    total: string
    untagged: number
    hidden: number
    /** The other companies in pairs that can't be compared because their books haven't started. */
    notStarted?: readonly string[]
  },
): string {
  const parts: string[] = []
  if (o.differing > 0) {
    const verb = o.differing === 1 ? 'differs' : 'differ'
    parts.push(`${plural(o.differing, 'pair', 'pairs')} ${verb} · ${naira(o.total)}`)
  }
  if (o.untagged > 0) parts.push(`${plural(o.untagged, 'line names', 'lines name')} no company`)
  if (o.hidden > 0) {
    parts.push(`${plural(o.hidden, 'pair includes', 'pairs include')} a company you can't see`)
  }
  const waiting = o.notStarted ?? []
  if (waiting.length > 0) {
    const names =
      waiting.length === 1
        ? (waiting[0] ?? '')
        : `${waiting.slice(0, -1).join(', ')} and ${waiting.at(-1)}`
    const has = waiting.length === 1 ? "hasn't" : "haven't"
    parts.push(
      waiting.length === 1
        ? `${names} ${has} started its books, so that pair can't be compared yet`
        : `${names} ${has} started their books, so those pairs can't be compared yet`,
    )
  }
  if (parts.length > 0) return parts.join(' · ')
  if (o.pairs === 0) return 'No amounts between companies to compare.'
  return `Every pair agrees at ${dueDateText(through)}.`
}

/** "2 deliveries received in November 2026 posted after it · ₦11,760,000.00". */
export function lateDeliveriesText(span: MonthSpan, count: number, amount: string): string {
  return `${plural(count, 'delivery', 'deliveries')} received in ${monthsText(span)} posted after it · ${naira(amount)}`
}

/**
 * The reopen approval's *Since then* row: "2 deliveries received in October posted on 1 Nov 2026;
 * they stay where they posted" (one posting day), or "… posted later; …" (several).
 */
export function sinceThenText(
  span: { from: string; through: string },
  count: number,
  postedOn: readonly string[],
): string {
  const days = [...new Set(postedOn)]
  const when = days.length === 1 && days[0] ? `on ${dueDateText(days[0])}` : 'later'
  const months =
    span.from.slice(0, 7) === span.through.slice(0, 7) ? monthName(span.from) : monthsText(span)
  const they = count === 1 ? 'it stays where it posted' : 'they stay where they posted'
  return `${plural(count, 'delivery', 'deliveries')} received in ${months} posted ${when}; ${they}`
}

/** "1 journal dated in November 2026 is waiting for approval. If it's approved after the lock, it expires." */
export function waitingJournalsText(span: MonthSpan, count: number): string {
  const is = count === 1 ? 'is' : 'are'
  const it = count === 1 ? "it's" : "they're"
  const expires = count === 1 ? 'it expires' : 'they expire'
  return `${plural(count, 'journal', 'journals')} dated in ${monthsText(span)} ${is} waiting for approval. If ${it} approved after the lock, ${expires}.`
}

/** "28 Nov" (a waiting bill's day; the month's heading names the year). */
const dayMonthText = (day: string): string => dueDateText(day).replace(/ \d{4}$/, '')

/**
 * (Finance slice 8) A bill waiting for approval, dated in the months a lock covers, after its
 * number. Locking touches no request: only an approval after the lock expires it (the bill goes
 * back to draft); a month reopened first lets it post as normal.
 */
export function waitingBillTail(on: string): string {
  return `is waiting for approval and dated ${dayMonthText(on)}. If it's approved after the lock, its request expires and the bill goes back to draft.`
}

/**
 * (Finance slice 9 PR 3, decision 0084) A bill payment's reversal waiting for approval, its
 * payment dated in the months a lock covers, after the bill's number. A note, never a blocker:
 * the reversal posts on the day it's approved, so it doesn't change the payment's month.
 */
export function waitingReversalTail(paidOn: string): string {
  return `· a reversal of its ${dayMonthText(paidOn)} payment is waiting for approval. It posts on the day it's approved, not in ${monthLabel(paidOn)}.`
}

/**
 * (Finance slice 10, decision 0086) A WHT remittance's reversal waiting for approval, the
 * remittance paid in the months a lock covers, after its description. A note, as above.
 */
export function waitingRemittanceTail(paidOn: string): string {
  return `· paid ${dayMonthText(paidOn)}. It posts on the day it's approved, not in ${monthLabel(paidOn)}.`
}

/** "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, …" */
export const waitingBillText = (number: string, on: string): string =>
  `${number} ${waitingBillTail(on)}`

/** Lock many's notice: "November 2026 locked for 2 companies", with any skipped after. */
export function lockManyNotice(
  span: string,
  locked: { count: number; name: string | null },
  skipped: number,
): string {
  const head =
    locked.count === 0
      ? `Nothing locked for ${span}`
      : locked.count === 1 && locked.name
        ? `${span} locked for ${locked.name}`
        : `${span} locked for ${plural(locked.count, 'company', 'companies')}`
  return skipped > 0 ? `${head}. ${plural(skipped, 'company', 'companies')} skipped` : head
}

/** Lock many's row for an id outside the member's companies: never its name. */
export const LOCK_MANY_HIDDEN_NAME = 'A company'
/** Lock many's row for a company that failed for a reason the app didn't expect. */
export const LOCK_MANY_FAILED_MESSAGE =
  'Something went wrong locking this company. Try locking it on its own.'
export const LOCK_MANY_HIDDEN_MESSAGE = "You can't lock this company."

/**
 * (Finance slice 8) 2100 per vendor against its open bills: "Trade payables agree with open
 * bills", or "2 vendors differ · ₦80,000.00".
 */
export function tradePayablesText(differing: number, total: string): string {
  if (differing === 0) return 'Trade payables agree with open bills.'
  const verb = differing === 1 ? 'differs' : 'differ'
  return `${plural(differing, 'vendor', 'vendors')} ${verb} from open bills · ${naira(total)}`
}

/**
 * (Finance slice 8) Deliveries received `days` days or more before the span's end with value no
 * approved bill clears: "3 deliveries over 60 days without a bill · ₦19,600,000.00".
 */
export function goodsUnbilledText(count: number, amount: string, days: number): string {
  if (count === 0) return `No goods received over ${days} days without a bill.`
  return `${plural(count, 'delivery', 'deliveries')} over ${days} days without a bill · ${naira(amount)}`
}

/**
 * A row: "GRN-0003 · BUA Distributors Ltd · 62 days", with "on BILL-0004, waiting for approval"
 * when a bill waiting for approval takes it.
 */
export function goodsUnbilledRow(
  grn: string,
  vendor: string,
  days: number,
  waitingOn: string | null,
): string {
  const head = `${grn} · ${vendor} · ${plural(days, 'day', 'days')}`
  return waitingOn ? `${head} · on ${waitingOn}, waiting for approval` : head
}

/** (Finance slice 10) One WHT period: "₦892,000.00 to the NRS by 21 Jan 2027". */
export type WhtPeriodFigure = {
  /** "2026-12-01". */
  month: string
  authorityLabel: string
  amount: string
  dueOn: string | null
}

/** A period with no due-date rule still shows, undated. */
const whtFigure = (p: WhtPeriodFigure) =>
  `${naira(p.amount)} to the ${p.authorityLabel}${p.dueOn ? ` by ${dueDateText(p.dueOn)}` : ', due date not set'}`

/**
 * (Finance slice 10) WHT ready to remit. Open: what is overdue at the span's end, in all
 * ("₦300,000.00 not remitted by its due date"; each period is a row, so it isn't said twice), or
 * reversals waiting. Done: the WHT left with its due dates (a period with no due-date rule
 * undated), or that there is none.
 */
export function whtToRemitText(
  span: MonthSpan,
  overdue: readonly (WhtPeriodFigure & { dueOn: string })[],
  waiting: number,
  current: readonly WhtPeriodFigure[],
): string {
  if (overdue.length > 0) {
    const total = overdue.reduce((t, p) => t.plus(p.amount), new Decimal(0))
    const by = overdue.length === 1 ? 'by its due date' : 'by their due dates'
    return `${naira(total)} not remitted ${by}`
  }
  if (waiting > 0) {
    return `${plural(waiting, 'payment reversal', 'payment reversals')} with WHT waiting for approval in ${monthsText(span)}`
  }
  if (current.length === 0) return `Nothing left to remit for ${monthsText(span)}.`
  return current.map(whtFigure).join(' · ')
}

/** (Finance slice 10) A row: "October 2026 · NRS · due 21 Nov 2026". */
export const whtPeriodRow = (p: WhtPeriodFigure): string =>
  `${monthLabel(p.month)} · ${p.authorityLabel}${p.dueOn ? ` · due ${dueDateText(p.dueOn)}` : ''}`

/** (Finance slice 10) 2310 and 2315 per vendor: "WHT payable agrees with payments and remittances." */
export function whtPayableText(differing: number, total: string): string {
  if (differing === 0) return 'WHT payable agrees with payments and remittances.'
  const verb = differing === 1 ? 'differs' : 'differ'
  return `${plural(differing, 'vendor', 'vendors')} ${verb} from payments and remittances · ${naira(total)}`
}

/**
 * (Finance slice 13) Unmatched money in still open as at the span's end: "3 payments still in
 * Unmatched money in · ₦3,100,000.00", or that none is.
 */
export function unmatchedOpenText(through: string, count: number, total: string): string {
  if (count === 0) return `Nothing left in Unmatched money in at ${dueDateText(through)}.`
  const n = plural(count, 'payment', 'payments')
  return new Decimal(total).gt(0)
    ? `${n} still in Unmatched money in · ${naira(total)}`
    : `${n} still in Unmatched money in`
}

/**
 * (Finance slice 13) Paystack clearing against the payments Paystack hasn't paid out yet:
 * "Paystack clearing is ₦2,000.00 less than the payments Paystack still owes you at 31 Jan
 * 2027", with flagged settlements counted. `lean` is how the books stand against those payments
 * (null when several Paystack accounts lean different ways).
 */
export function paystackClearingText(
  through: string,
  off: string,
  gateways: number,
  flagged: number,
  lean: 'less' | 'more' | null = null,
): string {
  const flags = flagged > 0 ? ` · ${plural(flagged, 'settlement', 'settlements')} flagged` : ''
  const owed = 'the payments Paystack still owes you'
  if (gateways === 0) {
    return `Paystack clearing matches ${owed} at ${dueDateText(through)}${flags}.`
  }
  const where = gateways > 1 ? ` on ${gateways} Paystack accounts` : ''
  const by = lean ? `${naira(off)} ${lean} than` : `${naira(off)} off`
  return `Paystack clearing is ${by} ${owed}${where} at ${dueDateText(through)}${flags}`
}

/**
 * (Finance slice 14) Each bank account against its last statement: "Every bank account agrees
 * with its statement at 31 Dec 2026", else how many don't ("2 bank accounts differ from their
 * statements · 6 lines to match").
 */
export function bankStatementsText(
  through: string,
  o: { differs: number; short: number; toMatch: number },
): string {
  if (o.differs === 0 && o.short === 0)
    return `Every bank account agrees with its last statement at ${dueDateText(through)}.`
  const parts = [
    o.differs > 0 &&
      plural(
        o.differs,
        'bank account differs from its statement',
        'bank accounts differ from their statements',
      ),
    o.short > 0 &&
      `${plural(o.short, "bank account's", "bank accounts'")} last statement ends before ${dueDateText(through)}`,
    o.toMatch > 0 && `${plural(o.toMatch, 'line', 'lines')} to match`,
  ]
  return parts.filter(Boolean).join(' · ')
}
