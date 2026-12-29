import { Decimal, toMoneyString } from '../common/decimal'
import type { NigerianState } from '../common/nigeria'
import { billLineWht } from './bills-maths'

// A bill payment's maths (Finance slice 9 plan §2 rules 7–10, §4; decisions 0062 and 0083).
// Decimal throughout, half up, rounded once per figure; 0111's checks hold the same rules. No
// rate, multiplier or limit lives here: every one is passed in from `statutory_rules`.

/** Bill total less what live payments settled, never below zero. */
export function outstanding(total: string, settledLive: readonly string[]): string {
  const paid = settledLive.reduce((t, s) => t.plus(s), new Decimal(0))
  return toMoneyString(Decimal.max(new Decimal(total).minus(paid), 0))
}

export type BaseLine = {
  /** The line's before-VAT amount. */
  amount: string
  /** Σ the bases of earlier live payments on this line. */
  basesBefore: string
}

/**
 * Each line's WHT base for this payment (rule 7): its before-VAT amount × settle ÷ bill total,
 * half up to the kobo, never more than is left of the line; with `settlesRest`, exactly what is
 * left, so the bases of every payment add up to the line to the kobo. VAT and the bill's invoice
 * rounding carry no WHT.
 */
export function lineBases(
  lines: readonly BaseLine[],
  total: string,
  settle: string,
  settlesRest: boolean,
): string[] {
  return lines.map((l) => {
    const left = Decimal.max(new Decimal(l.amount).minus(l.basesBefore), 0)
    if (settlesRest) return toMoneyString(left)
    const share = new Decimal(toMoneyString(new Decimal(l.amount).times(settle).div(total)))
    return toMoneyString(Decimal.min(share, left))
  })
}

/** round(base × rate × multiplier ÷ 100, 2), half up once. `rate` "2.0000" is 2%. */
export const whtLine = (w: { base: string; rate: string; multiplier: string }): string =>
  billLineWht(w.base, w.rate, w.multiplier)

export type SmallPayer = {
  /** The month's live bases to the vendor, this payment included, are within the limit. */
  exempt: boolean
  monthTotal: string
  /** This payment takes the month over the limit (earlier ones that month stay exempt). */
  crosses: boolean
}

/**
 * The small paying company's test (0083, Q4): this company's payments to the vendor in the
 * paid-on month, at their WHT bases, this one included, stay within the limit.
 */
export function smallPayerExempt(p: {
  monthBefore: string
  bases: readonly string[]
  limit: string
}): SmallPayer {
  const month = p.bases.reduce((t, b) => t.plus(b), new Decimal(p.monthBefore))
  const exempt = month.lte(p.limit)
  return {
    exempt,
    monthTotal: toMoneyString(month),
    crosses: !exempt && new Decimal(p.monthBefore).lte(p.limit),
  }
}

export type WhtAuthorityResult =
  | { authority: 'nrs' | 'state'; state: NigerianState | null }
  | { missing: 'state' }

/**
 * Who receives the WHT (rule 9): a resident person's state of residence; a company or a
 * non-resident, the NRS. A resident person with no state is missing.
 */
export function whtAuthorityOf(p: {
  kind: 'company' | 'individual'
  resident: boolean
  state: NigerianState | null
}): WhtAuthorityResult {
  if (p.kind === 'company' || !p.resident) return { authority: 'nrs', state: null }
  return p.state ? { authority: 'state', state: p.state } : { missing: 'state' }
}

/** What the bank paid (rule 10): settle less Σ WHT, which must stay above zero. */
export function paymentTotals(
  whtAmounts: readonly string[],
  settle: string,
): { wht: string; bank: string; positive: boolean } {
  const wht = whtAmounts.reduce((t, a) => t.plus(a), new Decimal(0))
  const bank = new Decimal(settle).minus(wht)
  return { wht: toMoneyString(wht), bank: toMoneyString(bank), positive: bank.gt(0) }
}
