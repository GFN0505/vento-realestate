import { Decimal, toMoneyString } from '../common/decimal'
import type { Currency } from '../common/schemas'
import { addMonthsKeepDay, firstOnPlanDayAfter, isCalendarDay } from './dates'
import { displayAmountNgn } from './money'
import {
  RESCHEDULE_FIELD_ERRORS,
  RESCHEDULE_MAX_MONTHS,
  RESCHEDULE_MIN_MONTHS,
  RESCHEDULE_START_WITHIN_MONTHS,
  type RescheduleError,
  type RescheduleInputs,
  type RescheduleLine,
  type RescheduleRefusal,
  type RescheduleResult,
  type RescheduleRow,
  type RescheduleTotals,
} from './reschedule-schema'
import { dueDateText } from './words'

// Reschedule (Sales slice 8 plan §2, decisions 0053 and 0054): one pure function beside
// `buildSchedule`, used by the sheet's preview and by the server, which rebuilds from the stored
// rows and refuses a different digest. decimal.js only. Rounding happens at named places only:
//   regular  = spread ÷ months, rounded UP to the whole naira, pound, dollar or euro;
//   last     = what's left, so the new instalments sum to the spread exactly (refused when ≤ 0);
//   ≈ NGN    = half up to the kobo at the sale's rate, display and the approval amount only.
// Paid rows never appear here: they stay as they are. A part-paid row gives a paid "part" row
// (its allocation moves to it, 0054); its rest and every unpaid row join the balance.

export type RescheduleArgs = {
  /** The sale's live rows with what's counted as paid on each. */
  lines: readonly RescheduleLine[]
  currency: Currency
  /** NGN per unit at the sale's own rate, for "≈ ₦"; ignored for NGN. */
  ngnRate: string | null | undefined
  months: number
  nextDueOn: string
  /** Lagos today. */
  today: string
}

const owing = (l: RescheduleLine) => new Decimal(l.amount).minus(l.paid)
const isOpen = (l: RescheduleLine) => owing(l).gt(0)
const isPart = (l: RescheduleLine) => isOpen(l) && new Decimal(l.paid).gt(0)
const sum = (values: readonly Decimal[]) => values.reduce((s, v) => s.plus(v), new Decimal(0))
const byPosition = (a: RescheduleLine, b: RescheduleLine) => a.position - b.position
/** Due dates, oldest first (ISO days sort as text). */
const days = (lines: readonly RescheduleLine[]) => lines.map((l) => l.dueOn).sort()
/** Charges due with the deposit go to the next due date; every other charge to the new last. */
const withDeposit = (l: RescheduleLine) => l.chargeDue === 'with_deposit'

/** `rescheduleLine` holds these; a caller that skipped it gets an error, never wrong rows. */
function assertLines(lines: readonly RescheduleLine[]): void {
  for (const l of lines) {
    if (owing(l).lt(0) || new Decimal(l.paid).lt(0)) {
      throw new RangeError(`Row ${l.id} has paid outside 0 to its amount`)
    }
    if (l.kind === 'charge' && (l.chargeId === null || l.chargeDue === null)) {
      throw new RangeError(`Charge row ${l.id} has no charge or due`)
    }
  }
}

/**
 * Why nothing can be spread, in the blockers' order, or null: nothing unpaid; only charges unpaid
 * (plan question 1: re-dating one fee is "moving one row", out of scope); the deposit unpaid.
 */
export function rescheduleRefusal(lines: readonly RescheduleLine[]): RescheduleRefusal | null {
  const open = lines.filter(isOpen)
  if (open.length === 0) return 'nothing_left'
  if (open.every((l) => l.kind === 'charge')) return 'only_charges_left'
  if (open.some((l) => l.kind === 'deposit')) return 'deposit_unpaid'
  return null
}

/** Months, then the next due date: today up to 12 months on. Every error that holds. */
function fieldErrors(args: RescheduleArgs): RescheduleError[] {
  const errors: RescheduleError[] = []
  const m = args.months
  if (!Number.isInteger(m) || m < RESCHEDULE_MIN_MONTHS || m > RESCHEDULE_MAX_MONTHS) {
    errors.push({ field: 'months', code: 'months', message: RESCHEDULE_FIELD_ERRORS.months })
  }
  const latest = addMonthsKeepDay(args.today, RESCHEDULE_START_WITHIN_MONTHS)
  const on = args.nextDueOn
  if (!isCalendarDay(on)) {
    errors.push({
      field: 'nextDueOn',
      code: 'next_due_on',
      message: RESCHEDULE_FIELD_ERRORS.notADate,
    })
  } else if (on < args.today) {
    errors.push({
      field: 'nextDueOn',
      code: 'next_due_on',
      message: RESCHEDULE_FIELD_ERRORS.beforeToday,
    })
  } else if (on > latest) {
    errors.push({
      field: 'nextDueOn',
      code: 'next_due_on',
      message: RESCHEDULE_FIELD_ERRORS.after(dueDateText(latest)),
    })
  }
  return errors
}

const result = (rest: Pick<RescheduleResult, 'errors' | 'refusal'>): RescheduleResult => ({
  rows: [],
  totals: null,
  digest: '',
  ...rest,
})

/** The new rows and the summary, or which field (or blocker) stops it. */
export function buildReschedule(args: RescheduleArgs): RescheduleResult {
  assertLines(args.lines)
  const refusal = rescheduleRefusal(args.lines)
  if (refusal) return result({ errors: [], refusal })
  const errors = fieldErrors(args)
  if (errors.length > 0) return result({ errors, refusal: null })
  const spreadOut = spreadOf(args)
  if ('error' in spreadOut) return result({ errors: [spreadOut.error], refusal: null })
  const rows = rowsOf(args, spreadOut)
  return {
    rows,
    totals: totalsOf(args, spreadOut),
    errors: [],
    refusal: null,
    digest: rescheduleDigest(rows),
  }
}

type Spread = {
  balance: Decimal
  spread: Decimal
  carried: Decimal
  regular: Decimal
  last: Decimal
  startNumber: number
  lastDueOn: string
}

function spreadOf(args: RescheduleArgs): Spread | { error: RescheduleError } {
  const n = args.months
  const balance = sum(args.lines.map(owing))
  const carried = sum(args.lines.filter((l) => l.kind === 'charge').map(owing))
  const spread = balance.minus(carried)
  const regular = n === 1 ? spread : spread.div(n).toDecimalPlaces(0, Decimal.ROUND_CEIL)
  const last = spread.minus(regular.times(n - 1))
  if (last.lte(0)) {
    return {
      error: { field: 'months', code: 'too_small', message: RESCHEDULE_FIELD_ERRORS.tooSmall(n) },
    }
  }
  return {
    balance,
    spread,
    carried,
    regular,
    last,
    startNumber: startNumberOf(args.lines),
    lastDueOn: addMonthsKeepDay(args.nextDueOn, n - 1),
  }
}

/** One after the highest instalment number that stays (paid in full, or the part kept). */
function startNumberOf(lines: readonly RescheduleLine[]): number {
  let highest = 0
  for (const l of lines) {
    const stays = !isOpen(l) || isPart(l)
    if (l.kind === 'instalment' && stays && (l.instalmentNumber ?? 0) > highest) {
      highest = l.instalmentNumber ?? 0
    }
  }
  return highest + 1
}

function rowsOf(args: RescheduleArgs, s: Spread): RescheduleRow[] {
  const cur = args.currency
  const rate = cur === 'NGN' ? null : (args.ngnRate ?? null)
  const row = (r: Omit<RescheduleRow, 'currency' | 'amountNgn'>): RescheduleRow => ({
    ...r,
    currency: cur,
    amountNgn: cur === 'NGN' ? r.amount : rate ? displayAmountNgn(r.amount, rate) : null,
  })
  const sorted = [...args.lines].sort(byPosition)
  const parts = sorted.filter(isPart).map((l) =>
    row({
      kind: l.kind,
      instalmentNumber: l.instalmentNumber,
      chargeId: l.chargeId,
      splitFromRowId: l.id,
      label: l.label,
      dueOn: l.dueOn,
      amount: l.paid,
      part: true,
    }),
  )
  const charges = (atDeposit: boolean, dueOn: string) =>
    sorted
      .filter((l) => l.kind === 'charge' && withDeposit(l) === atDeposit && isOpen(l))
      .map((l) =>
        row({
          kind: 'charge',
          instalmentNumber: null,
          chargeId: l.chargeId,
          splitFromRowId: null,
          label: l.label,
          dueOn,
          amount: toMoneyString(owing(l)),
          part: false,
        }),
      )
  const instalments: RescheduleRow[] = []
  for (let k = 0; k < args.months; k++) {
    const number = s.startNumber + k
    instalments.push(
      row({
        kind: 'instalment',
        instalmentNumber: number,
        chargeId: null,
        splitFromRowId: null,
        label: `Instalment ${number}`,
        dueOn: addMonthsKeepDay(args.nextDueOn, k),
        amount: toMoneyString(k < args.months - 1 ? s.regular : s.last),
        part: false,
      }),
    )
  }
  return [
    ...parts,
    ...charges(true, args.nextDueOn),
    ...instalments,
    ...charges(false, s.lastDueOn),
  ]
}

function totalsOf(args: RescheduleArgs, s: Spread): RescheduleTotals {
  const { lines, currency: cur, today } = args
  const open = [...lines].filter(isOpen).sort(byPosition)
  const instalments = lines.filter((l) => l.kind === 'instalment')
  // Not refused, so an instalment is open (the deposit is paid and not only charges are left).
  const earliest = open
    .filter((l) => l.kind === 'instalment')
    .reduce<RescheduleLine | null>((a, l) => (a === null || l.dueOn < a.dueOn ? l : a), null)
  const overdue = open.filter((l) => l.dueOn < today)
  const rate = cur === 'NGN' ? null : (args.ngnRate ?? null)
  const balance = toMoneyString(s.balance)
  return {
    balance,
    balanceNgn: cur === 'NGN' ? balance : rate ? displayAmountNgn(balance, rate) : null,
    spread: toMoneyString(s.spread),
    carried: toMoneyString(s.carried),
    paidKept: toMoneyString(sum(lines.map((l) => new Decimal(l.paid)))),
    months: args.months,
    startNumber: s.startNumber,
    regular: toMoneyString(s.regular),
    last: toMoneyString(s.last),
    firstDueOn: args.nextDueOn,
    lastDueOn: s.lastDueOn,
    // Unreachable fallback: not refused means an instalment is open.
    oldMonthly: earliest?.amount ?? toMoneyString(s.regular),
    oldEndsOn: days(instalments).at(-1) ?? s.lastDueOn,
    overdueMoving:
      overdue.length === 0
        ? null
        : {
            amount: toMoneyString(sum(overdue.map(owing))),
            since: days(overdue)[0] ?? today,
          },
    partRows: open.filter(isPart).map((l) => ({
      label: l.label,
      paid: l.paid,
      rest: toMoneyString(owing(l)),
    })),
    movedCharges: open
      .filter((l) => l.kind === 'charge')
      .map((l) => ({
        label: l.label,
        amount: toMoneyString(owing(l)),
        dueOn: withDeposit(l) ? args.nextDueOn : s.lastDueOn,
        with: withDeposit(l) ? ('with_deposit' as const) : ('with_last_instalment' as const),
      })),
  }
}

/**
 * Every row's kind, number, charge, source row, label, due date, amount and currency, in order.
 * The request sends the preview's digest; the server rebuilds from the stored rows and refuses a
 * different one ("A payment landed on SUB-0098 while you were here. …"). JSON per row, as
 * `scheduleDigest`, so a label holding a separator can't make two schedules read the same.
 */
export function rescheduleDigest(
  rows: readonly Pick<
    RescheduleRow,
    | 'kind'
    | 'instalmentNumber'
    | 'chargeId'
    | 'splitFromRowId'
    | 'label'
    | 'dueOn'
    | 'amount'
    | 'currency'
  >[],
): string {
  return rows
    .map((r) =>
      JSON.stringify([
        r.kind,
        r.instalmentNumber,
        r.chargeId,
        r.splitFromRowId,
        r.label,
        r.dueOn,
        r.amount,
        r.currency,
      ]),
    )
    .join('\n')
}

/**
 * The sheet's starting values (plan §2 *Defaults*): months = the unpaid and part-paid instalment
 * rows (Tunde: 7), within 1–60; next due = the plan's day (instalment 1's, counted from its date
 * so month-ends hold) at the first such date after today (Tunde: 1 Jan 2027).
 *
 * The anchor is the lowest-position instalment, which a reschedule never voids once paid. So after
 * an earlier reschedule that moved the day (say from the 14th to the 1st), the default lands on
 * the original plan's day again. It is only a starting value: the person edits **Next due**.
 */
export function rescheduleDefaults(
  lines: readonly RescheduleLine[],
  today: string,
): RescheduleInputs {
  const instalments = lines.filter((l) => l.kind === 'instalment').sort(byPosition)
  const open = instalments.filter(isOpen).length
  // A count of rows, not money; kept within what the sheet accepts.
  let months = open
  if (months > RESCHEDULE_MAX_MONTHS) months = RESCHEDULE_MAX_MONTHS
  if (months < RESCHEDULE_MIN_MONTHS) months = RESCHEDULE_MIN_MONTHS
  const first = instalments[0]
  const nextDueOn = first ? firstOnPlanDayAfter(first.dueOn, today) : addMonthsKeepDay(today, 1)
  return { months, nextDueOn }
}
