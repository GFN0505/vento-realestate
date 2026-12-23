import { Decimal } from '../common/decimal'
import type { Currency } from '../common/schemas'
import type { ScheduleChargeDue } from '../payments/catalog'
import { RESCHEDULE_FIELD_ERRORS, type RescheduleTotals } from '../payments/reschedule-schema'
import { CURRENCY_SYMBOLS, dueDateText, moneyText } from '../payments/words'
import { type EndKind, FX_RATE_SOURCE_LABELS, type FxRateSource } from './catalog'
import { RESCHEDULE_NOTE_REQUIRED } from './reschedule-schema'

// Every sentence of the reschedule spec's *UI copy* (Sales slice 8 plan §4), so the sheet, the
// server's refusals, the approval, the statement and the email say the same thing. Dates as
// "1 Feb 2027", money with its currency and kobo; "≈ ₦" in whole naira, as the spec shows it.
// Staff words never mention AML to a buyer: only the blockers (staff) do.

const d = dueDateText

/** "4268880.00" → "₦4,268,880": half up to the whole naira. */
function wholeNaira(amountNgn: string): string {
  const whole = new Decimal(amountNgn).toDecimalPlaces(0).toFixed(0)
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

/** "1960.000000" → "₦1,960"; "1960.250000" → "₦1,960.25". */
function rateNaira(rate: string): string {
  const [whole = '0', minor] = new Decimal(rate).toString().split('.')
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${minor ? `.${minor}` : ''}`
}

/** "1 month", "12 months". */
const monthsText = (n: number) => `${n} ${n === 1 ? 'month' : 'months'}`

/** "once", "twice", "3 times". */
function times(n: number): string {
  return n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`
}

const sum = (a: string, cur: Currency) => moneyText(a, cur)
/** Approvers in step order, as the ending reads them: "Aisha Bello, Olumide Bankole". */
const names = (approvers: readonly string[]) => approvers.join(', ')

/** "Survey fee ₦250,000.00 moves to 1 Jan 2028, with the last instalment." */
function chargeMoves(
  c: { label: string; amount: string; dueOn: string; with: ScheduleChargeDue },
  cur: Currency,
): string {
  const when = c.with === 'with_deposit' ? 'the next due date' : 'with the last instalment'
  return `${c.label} ${sum(c.amount, cur)} moves to ${d(c.dueOn)}, ${when}.`
}

export const RESCHEDULE_WORDS = {
  menuItem: 'Reschedule plan',
  command: 'Reschedule plan',
  title: 'Reschedule plan',
  /** "Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00". */
  header: (buyer: string, place: string, months: number, total: string, cur: Currency) =>
    `${buyer} · ${place} · ${monthsText(months)} · ${sum(total, cur)}`,
  /** "Rescheduled once before, on 20 Dec 2026."; null when it never was. */
  before: (count: number, lastOn: string | null) =>
    count === 0 || !lastOn
      ? null
      : count === 1
        ? `Rescheduled once before, on ${d(lastOn)}.`
        : `Rescheduled ${times(count)} before, last on ${d(lastOn)}.`,
  /** The approval's facts: "Rescheduled before: never". */
  beforeFact: (count: number, lastOn: string | null) =>
    count === 0 || !lastOn
      ? 'Rescheduled before: never'
      : `Rescheduled before: ${times(count)}, last on ${d(lastOn)}`,

  fields: {
    months: 'New months',
    monthsHelp: '1 to 60',
    nextDue: 'Next due',
    nextDueHelp: 'Then the same day each month',
    reason: 'Reason',
    why: 'Why?',
    /**
     * Owner decision L4 (23 Dec 2026): the note shows to everyone who can view the sale, so the
     * spec's "Approvers read this. The buyer doesn't." no longer holds.
     */
    whyHelp:
      "Anyone who can see this sale can read this. The buyer can't. Leave out personal details.",
  },
  errors: { ...RESCHEDULE_FIELD_ERRORS, note: RESCHEDULE_NOTE_REQUIRED },

  /** Old → new: "Monthly ₦4,200,000.00 → ₦2,450,000.00", "Ends …", "Balance stays …". */
  summary: (t: RescheduleTotals, cur: Currency): string[] => [
    `Monthly ${sum(t.oldMonthly, cur)} → ${sum(t.regular, cur)}`,
    `Ends ${d(t.oldEndsOn)} → ${d(t.lastDueOn)}`,
    `Balance stays ${sum(t.balance, cur)}`,
  ],
  noCharges: 'No interest or charges are added.',
  /** What stays and moves, each line only when it applies. */
  stays: (t: RescheduleTotals, cur: Currency): string[] => [
    ...(new Decimal(t.paidKept).gt(0)
      ? [`Paid rows stay as they are · ${sum(t.paidKept, cur)} paid`]
      : []),
    ...(t.overdueMoving
      ? [
          `${sum(t.overdueMoving.amount, cur)} overdue since ${d(t.overdueMoving.since)} moves into the new schedule.`,
        ]
      : []),
    ...t.partRows.map(
      (p) => `${p.label}: ${sum(p.paid, cur)} paid stays; ${sum(p.rest, cur)} joins the balance.`,
    ),
    ...t.movedCharges.map((c) => chargeMoves(c, cur)),
  ],
  chargeMoves,
  /** "≈ ₦4,268,880 at ₦1,960/£, CBN". */
  approx: (amountNgn: string) => `≈ ${wholeNaira(amountNgn)}`,
  atRate: (rate: string, cur: Currency, source: FxRateSource) =>
    `at ${rateNaira(rate)}/${CURRENCY_SYMBOLS[cur]}, ${FX_RATE_SOURCE_LABELS[source]}`,
  /** "£19,600.00 ≈ ₦38,416,000"; the amount alone for naira. */
  balanceWithNaira: (balance: string, cur: Currency, balanceNgn: string | null) =>
    cur === 'NGN' || !balanceNgn
      ? sum(balance, cur)
      : `${sum(balance, cur)} ≈ ${wholeNaira(balanceNgn)}`,

  columns: { now: 'Now', new: 'New', showCurrent: 'Show the current schedule' },
  showAll: (n: number) => `Show all ${n} rows`,
  needsApproval: (who: string) =>
    `Needs approval by ${who}. The current schedule stays until then.`,
  buttons: {
    send: 'Send for approval',
    keep: 'Keep schedule',
    openReceipt: 'Open receipt',
    openApprovals: 'Open Approvals',
    seeRequest: 'See the request',
    cancelRequest: 'Cancel request',
    approve: 'Approve new schedule',
    reject: 'Reject',
    askAgain: 'Ask again',
  },

  blockers: {
    notActive: (ref: string) => `${ref} isn't active any more.`,
    nothingLeft: (ref: string) => `Nothing is left to pay on ${ref}.`,
    onlyChargesLeft: (ref: string) =>
      `Only fees are left to pay on ${ref}. There's nothing to spread over months.`,
    depositUnpaid: (ref: string) =>
      `The deposit isn't fully paid on ${ref}. Record the deposit before rescheduling.`,
    /** "(RCT-0040)" only when the receipt has a number. */
    cashHeld: (held: string, cur: Currency, receipt: string | null) =>
      `${sum(held, cur)} is held for AML review on this sale${receipt ? ` (${receipt})` : ''}. Clear it or reverse it before rescheduling.`,
    reversalWaiting: (receipt: string | null) =>
      `${receipt ?? 'A receipt'} has a reversal waiting for approval. Decide it first.`,
    endWaiting: (kind: EndKind, ref: string) =>
      `${kind === 'defaulted' ? 'A default' : 'A cancellation'} is waiting for approval on ${ref}. Decide it first.`,
    rescheduleWaiting: (ref: string) =>
      `A new schedule for ${ref} is already waiting for approval.`,
  },
  refusals: {
    scheduleChanged: (ref: string) =>
      `A payment landed on ${ref} while you were here. Check the new schedule and send for approval.`,
    moneyMismatch: "This sale's money doesn't add up. Ask Finance to check its receipts.",
    noRule: (company: string) =>
      `Rescheduling a payment plan needs an approval rule for ${company}. Ask an owner to add one in Approval rules.`,
    notAllowed: 'Only people who edit sales can ask to reschedule a plan.',
  },

  banner: {
    title: (who: string) => `New schedule waiting for approval by ${who}`,
    asked: (name: string, on: string) =>
      `Asked by ${name} on ${d(on)}. The current schedule stays until it's approved.`,
  },
  /** The ending sheet's new blocker. */
  endingBlocked: (ref: string) =>
    `A new schedule is waiting for approval on ${ref}. Decide it first.`,

  approval: {
    title: (ref: string) => `Reschedule ${ref}`,
    who: (buyer: string, place: string) => `${buyer} · ${place}`,
    balance: (balance: string, cur: Currency) => `Balance ${sum(balance, cur)} · stays the same`,
    overdue: (amount: string, cur: Currency, days: number) =>
      `Overdue now ${sum(amount, cur)} · ${days} ${days === 1 ? 'day' : 'days'} · cleared by this`,
    ownRequest: 'You asked for this new schedule, so someone else approves it.',
  },
  expired: {
    paymentLanded: 'A payment landed after this was asked. Ask again.',
    versionChanged: 'The schedule changed after this was asked. Ask again.',
    /**
     * Held cash or a reversal: Finance-level facts, so the note (shown in the sale's Activity to
     * every Sales viewer) never names a receipt, a reversal or AML (security L1).
     */
    somethingChanged: 'Something changed on this sale after it was asked. Ask again.',
    startPassed: (on: string) =>
      `The new schedule starts on ${d(on)}, which has passed. Ask again with a later date.`,
  },
  toasts: {
    sent: (approver: string) => `Sent to ${approver} for approval`,
    cancelled: 'Request cancelled',
    emailed: (callName: string) => `New schedule approved · emailed to ${callName}`,
    noEmail: (callName: string) =>
      `New schedule approved · ${callName} has no email. Share the statement from the sale.`,
    notEmailed: (callName: string) =>
      `New schedule approved · not emailed to ${callName}. Email the statement from the sale.`,
  },

  card: {
    header: (months: number, on: string) =>
      `Payment plan · ${monthsText(months)} · rescheduled ${d(on)}`,
    part: 'part',
    earlier: (n: number) => `Earlier schedules (${n})`,
    version: (v: number, months: number, from: string | null, replacedOn: string) =>
      `Version ${v} · ${months} monthly ${months === 1 ? 'instalment' : 'instalments'}${from ? ` from ${d(from)}` : ''} · replaced ${d(replacedOn)}`,
    people: (asker: string, approvers: readonly string[]) =>
      `Asked by ${asker} · approved by ${names(approvers)}`,
  },
  activity: {
    rescheduled: (months: number, from: string, approvers: readonly string[]) =>
      `Payment plan rescheduled · ${monthsText(months)} from ${d(from)} · approved by ${names(approvers)}`,
    asked: (name: string) => `Reschedule asked by ${name}`,
    expired: 'Reschedule request expired: a payment landed',
  },
  statementLine: (on: string) => `Schedule revised on ${d(on)}. Balance unchanged.`,

  email: {
    subject: (organization: string, unit: string) =>
      `${organization}: your new payment schedule for Unit ${unit}`,
    /** "Hello Tunde, as agreed, your balance of … is now 12 monthly payments of … from …". */
    intro: (
      callName: string,
      t: Pick<RescheduleTotals, 'balance' | 'months' | 'regular' | 'firstDueOn'>,
      cur: Currency,
      unit: string,
      project: string,
    ) =>
      `Hello ${callName}, as agreed, your balance of ${sum(t.balance, cur)} for Unit ${unit}, ${project} is now ${t.months} monthly ${t.months === 1 ? 'payment' : 'payments'} of ${sum(t.regular, cur)} from ${d(t.firstDueOn)}.`,
    lastPayment: (last: string, cur: Currency, on: string) =>
      `The last payment is ${sum(last, cur)} on ${d(on)}.`,
    unchanged: "Payments you've already made are unchanged.",
    payTo: (bank: string, account: string, accountName: string, ref: string) =>
      `Pay to ${bank} ${account} (${accountName}), narration ${ref}.`,
    payForeign: (bank: string, cur: Currency, account: string, accountName: string, ref: string) =>
      `Pay by foreign transfer to ${bank} ${cur} ${account} (${accountName}), narration ${ref}.`,
    attached: 'Your statement of account with the full schedule is attached.',
    footer: 'We will never ask you to pay into a new account by email.',
  },
  delivery: {
    notEmailed: (callName: string) =>
      `The new schedule wasn't emailed to ${callName}. Email the statement from the sale.`,
    noEmail: (callName: string) => `${callName} has no email. Share the statement from the sale.`,
  },
  notifications: {
    asks: (maker: string, ref: string, amountNgn: string) =>
      `${maker} asks to reschedule ${ref} · ${moneyText(amountNgn, 'NGN')}`,
    approved: (ref: string, callName: string) =>
      `New schedule for ${ref} approved · emailed to ${callName}`,
    rejected: (ref: string, approver: string) => `New schedule for ${ref} rejected by ${approver}`,
    expired: (ref: string) =>
      `New schedule for ${ref} expired: a payment landed after it was asked`,
  },
} as const
