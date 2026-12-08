import { Decimal, toMoneyString } from '../common/decimal'
import type { Currency } from '../common/schemas'
import { FIRST_INSTALMENT_WITHIN_MONTHS } from './catalog'
import { addMonthsKeepDay } from './dates'
import { displayAmountNgn } from './money'
import type {
  ScheduleError,
  ScheduleInputParsed,
  ScheduleResult,
  ScheduleRow,
  ScheduleTotals,
} from './schedule-schema'
import { dueDateText, moneyText, planPercentText } from './words'

// The schedule (spec *The schedule*, plan §4, decision 0042): one pure function, used by the plan
// step in the browser and by the server, which never trusts the browser's rows. decimal.js only;
// no number ever holds money. Rounding happens at three named places and nowhere else:
//   deposit      = contract × % ÷ 100, half up to the kobo or cent (or the amount typed);
//   instalment   = (contract − deposit) ÷ N, rounded UP to the whole naira, pound, dollar or euro;
//   last         = what's left, so the rows sum to the contract price plus charges exactly.

export const PAID_IN_FULL = 'Paid in full with the deposit.'

type Built = { rows: ScheduleRow[]; totals: ScheduleTotals }
type Fail = { errors: ScheduleError[] }

const fail = (field: ScheduleError['field'], message: string): Fail => ({
  errors: [{ field, message }],
})

/** Builds the rows of a schedule, or says which field stops it. */
export function buildSchedule(input: ScheduleInputParsed): ScheduleResult {
  let built: Built | Fail
  try {
    built = build(input)
  } catch (error) {
    // toMoneyString refuses a figure numeric(14,2) can't hold; say so on the price.
    if (!(error instanceof RangeError)) throw error
    built = fail('contractPrice', 'That price is too large for a schedule.')
  }
  if ('errors' in built) return { rows: [], totals: null, errors: built.errors, digest: '' }
  return { ...built, errors: [], digest: scheduleDigest(built.rows) }
}

/**
 * Every row's kind, charge, label, due date, amount and currency, in order. Sales sends the
 * preview's digest when it creates the subscription; the server rebuilds and refuses a different
 * one ("The plan changed. …"), so a new currency, charge or label is caught as well as a new
 * figure. JSON per row, so a label holding "|" or ";" can't make two schedules read the same.
 */
export function scheduleDigest(
  rows: readonly Pick<
    ScheduleRow,
    'kind' | 'chargeIndex' | 'label' | 'dueOn' | 'amount' | 'currency'
  >[],
): string {
  return rows
    .map((r) => JSON.stringify([r.kind, r.chargeIndex, r.label, r.dueOn, r.amount, r.currency]))
    .join('\n')
}

function depositOf(input: ScheduleInputParsed, price: Decimal): Decimal {
  if (input.deposit.by === 'amount') return new Decimal(input.deposit.amount)
  return price.times(input.deposit.percent).div(100).toDecimalPlaces(2)
}

function build(input: ScheduleInputParsed): Built | Fail {
  const cur = input.currency
  const price = new Decimal(input.contractPrice)
  const deposit = depositOf(input, price)
  const minimum = price.times(input.depositMinPercent).div(100).toDecimalPlaces(2)
  if (deposit.gt(price)) return fail('deposit', "The deposit can't be more than the price.")
  if (deposit.lt(minimum)) {
    return fail(
      'deposit',
      `Deposit must be at least ${planPercentText(input.depositMinPercent)} (${moneyText(minimum, cur)}).`,
    )
  }
  if (deposit.lte(0)) return fail('deposit', `Enter a deposit above ${moneyText('0', cur)}.`)

  const remainder = price.minus(deposit)
  if (remainder.isZero() && input.months > 0) {
    return fail(
      'months',
      'The deposit is the whole price, so there is nothing to pay monthly. Set months to 0.',
    )
  }
  const plan = remainder.isZero() ? { months: 0, first: null } : instalmentPlan(input, remainder)
  if ('errors' in plan) return plan

  const rows: ScheduleRow[] = []
  const rate = cur === 'NGN' ? null : (input.ngnRate ?? null)
  const push = (row: Omit<ScheduleRow, 'position' | 'currency' | 'amountNgn'>) => {
    const amount = row.amount
    rows.push({
      ...row,
      position: rows.length + 1,
      currency: cur,
      amountNgn: cur === 'NGN' ? amount : rate ? displayAmountNgn(amount, rate) : null,
    })
  }
  const charges = input.charges.map((c, index) => ({ ...c, index }))
  const chargeRows = (due: 'with_deposit' | 'with_last_instalment', dueOn: string) => {
    for (const c of charges.filter((x) => x.due === due)) {
      push({
        kind: 'charge',
        instalmentNumber: null,
        chargeIndex: c.index,
        label: c.label,
        dueOn,
        amount: c.amount,
      })
    }
  }

  push({
    kind: 'deposit',
    instalmentNumber: null,
    chargeIndex: null,
    label: plan.months === 0 ? 'Full payment' : 'Deposit',
    dueOn: input.depositDueOn,
    amount: toMoneyString(deposit),
  })
  chargeRows('with_deposit', input.depositDueOn)
  let lastOn = input.depositDueOn
  if (plan.months > 0 && plan.first) {
    for (let k = 1; k <= plan.months; k++) {
      lastOn = addMonthsKeepDay(plan.first, k - 1)
      push({
        kind: 'instalment',
        instalmentNumber: k,
        chargeIndex: null,
        label: `Instalment ${k}`,
        dueOn: lastOn,
        amount: toMoneyString(k < plan.months ? plan.regular : plan.last),
      })
    }
  }
  chargeRows('with_last_instalment', lastOn)

  const chargesTotal = input.charges.reduce((s, c) => s.plus(c.amount), new Decimal(0))
  const total = price.plus(chargesTotal)
  const instalments = rows.filter((r) => r.kind === 'instalment')
  return {
    rows,
    totals: {
      contractPrice: toMoneyString(price),
      chargesTotal: toMoneyString(chargesTotal),
      total: toMoneyString(total),
      totalNgn:
        cur === 'NGN'
          ? toMoneyString(total)
          : rate
            ? displayAmountNgn(total.toFixed(2), rate)
            : null,
      deposit: toMoneyString(deposit),
      depositPercent: deposit.div(price).times(100).toDecimalPlaces(2).toFixed(2),
      depositDueOn: input.depositDueOn,
      fullPayment: plan.months === 0,
      months: plan.months,
      firstInstalmentOn: plan.first,
      regularInstalment: instalments[0]?.amount ?? null,
      lastInstalment: instalments.at(-1)?.amount ?? null,
      lastInstalmentOn: instalments.at(-1)?.dueOn ?? null,
    },
  }
}

type InstalmentPlan = { months: number; first: string; regular: Decimal; last: Decimal }

function instalmentPlan(input: ScheduleInputParsed, remainder: Decimal): InstalmentPlan | Fail {
  const n = input.months
  const max = input.maxMonths
  if (max === 0) return fail('months', 'This plan is paid in full with the deposit.')
  if (n < 1) return fail('months', `Choose how many months, from 1 to ${max}.`)
  if (n > max) return fail('months', `Choose up to ${max} months.`)

  const first = input.firstInstalmentOn ?? addMonthsKeepDay(input.depositDueOn, 1)
  if (first <= input.depositDueOn) {
    return fail(
      'firstInstalmentOn',
      `The first instalment must be after the deposit date, ${dueDateText(input.depositDueOn)}.`,
    )
  }
  const latest = addMonthsKeepDay(input.depositDueOn, FIRST_INSTALMENT_WITHIN_MONTHS)
  if (first > latest) {
    return fail(
      'firstInstalmentOn',
      `The first instalment must be within ${FIRST_INSTALMENT_WITHIN_MONTHS} months of the deposit date, by ${dueDateText(latest)}.`,
    )
  }

  const regular = remainder.div(n).toDecimalPlaces(0, Decimal.ROUND_CEIL)
  const last = n === 1 ? remainder : remainder.minus(regular.times(n - 1))
  if (last.lte(0)) {
    return fail('months', `${n} instalments are too small to round. Use fewer months.`)
  }
  return { months: n, first, regular: n === 1 ? remainder : regular, last }
}

/** "24 × ₦2,479,167.00 from 14 Jan 2027 · last ₦2,479,159.00", or the full-payment line. */
export function instalmentsLine(totals: ScheduleTotals, currency: Currency): string {
  if (totals.fullPayment || !totals.regularInstalment || !totals.firstInstalmentOn) {
    return PAID_IN_FULL
  }
  const head = `${totals.months} × ${moneyText(totals.regularInstalment, currency)} from ${dueDateText(totals.firstInstalmentOn)}`
  if (totals.lastInstalment === totals.regularInstalment || !totals.lastInstalment) return head
  return `${head} · last ${moneyText(totals.lastInstalment, currency)}`
}
