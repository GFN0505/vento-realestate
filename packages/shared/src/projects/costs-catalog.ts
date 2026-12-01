import { Decimal, toMoneyString } from '../common/decimal'

// Projects & site, slice 3 (plan §2): material groups, units, limits and the pure money rules
// the BoQ, the budget view, the rates page and Home share. Every sum is Decimal on the stored
// kobo values, never floats (decision 0034).

export const MATERIAL_GROUPS = [
  'cement_concrete',
  'steel',
  'blocks_masonry',
  'aggregates',
  'roofing',
  'finishes',
  'mep',
  'fuel',
  'labour',
  'other',
] as const
export type MaterialGroup = (typeof MATERIAL_GROUPS)[number]

export const MATERIAL_GROUP_LABELS: Record<MaterialGroup, string> = {
  cement_concrete: 'Cement & concrete',
  steel: 'Steel',
  blocks_masonry: 'Blocks & masonry',
  aggregates: 'Sand & aggregates',
  roofing: 'Roofing',
  finishes: 'Finishes',
  mep: 'MEP',
  fuel: 'Fuel',
  labour: 'Labour',
  other: 'Other',
}

/**
 * Where a rate came from. `po` is written only by slice 4's PO approval; people add `quote`
 * (with a supplier) or `manual` (shown "Entered").
 */
export const RATE_SOURCES = ['po', 'quote', 'manual'] as const
export type RateSource = (typeof RATE_SOURCES)[number]

export const RATE_SOURCE_LABELS: Record<RateSource, string> = {
  po: 'Purchase order',
  quote: 'Quote',
  manual: 'Entered',
}

/**
 * Where committed and actual costs come from. `none` in slice 3 (they read ₦0 and the screens
 * say why); `purchasing` once slice 4's POs and goods received fill phaseCosts().
 */
export const COSTS_FROM = ['none', 'purchasing'] as const
export type CostsFrom = (typeof COSTS_FROM)[number]

/** The unit datalist's suggestions; any 1–16 characters are accepted. */
export const COMMON_UNITS = [
  'bag',
  'tonne',
  'kg',
  'm',
  'm²',
  'm³',
  'pc',
  'nr',
  'trip',
  'litre',
  'roll',
  'sheet',
  'day',
  'item',
  'sum',
] as const

/** A lump or provisional sum: quantity 1, this unit, rate = amount. */
export const LUMP_SUM_UNIT = 'sum'

/** Items per project (question 19). */
export const MAX_BOQ_ITEMS = 10_000
/** Undo an import within this many days (PR 2). */
export const UNDO_DAYS = 7
/** The rates page's 6-month line: points from this many months back, at most this many. */
export const RATE_HISTORY_MONTHS = 6
export const RATE_HISTORY_POINTS = 12
/** BoQ pages: 50 items, up to 100. */
export const BOQ_PAGE_SIZE = 50
/** The MD's *Budget variance* panel. */
export const BUDGET_PANEL_LIMIT = 6

/** Statuses that can keep an original budget: construction has started (question 7). */
export const BASELINE_STATUSES = ['in_construction', 'completed', 'handed_over'] as const

const ZERO = new Decimal(0)

/**
 * A worked-out figure for display (at today's rates, a material's effect), to the kobo, half
 * up, never capped: unlike a stored amount it may pass ₦999,999,999,999.99 (a ₦9.8bn quote on
 * 18,400 bags), and a figure on screen must never abort a valid write or a read.
 */
export function displayMoney(value: string | number | Decimal): string {
  const rounded = new Decimal(value).toDecimalPlaces(2)
  return rounded.isZero() ? '0.00' : rounded.toFixed(2)
}

/** A quantity sum for display, to 3 decimals, never capped. */
export function displayQuantity(value: string | number | Decimal): string {
  return new Decimal(value).toDecimalPlaces(3).toFixed(3)
}

/** quantity × rate, rounded half up to the kobo: what Postgres's round(q * r, 2) gives. */
export function lineAmount(quantity: string, rate: string): string {
  return toMoneyString(new Decimal(quantity).times(rate))
}

/** quantity × rate would not fit numeric(14,2) ("amount too large"). */
export function isAmountTooLarge(quantity: string, rate: string): boolean {
  try {
    lineAmount(quantity, rate)
    return false
  } catch {
    return true
  }
}

/** Σ amounts, exact. */
export function sumMoney(amounts: readonly string[]): string {
  return toMoneyString(amounts.reduce((a, v) => a.plus(v), ZERO))
}

/** Each phase's budget: the sum of its items' amounts. */
export function phaseBudgets(
  items: readonly { phaseId: string; amount: string }[],
): Map<string, string> {
  const sums = new Map<string, Decimal>()
  for (const i of items) sums.set(i.phaseId, (sums.get(i.phaseId) ?? ZERO).plus(i.amount))
  return new Map([...sums].map(([k, v]) => [k, toMoneyString(v)]))
}

/**
 * *At today's rates*: Σ (latest − BoQ rate) × quantity over items linked to a material with a
 * latest rate, rounded once at the end. Shown beside the BoQ, never applied to it.
 */
export function atTodayRates(
  items: readonly { quantity: string; rate: string; latestRate: string | null }[],
): string {
  let sum = ZERO
  for (const i of items) {
    if (i.latestRate === null) continue
    sum = sum.plus(new Decimal(i.latestRate).minus(i.rate).times(i.quantity))
  }
  return displayMoney(sum)
}

/** "13.9": the change from `base` to `latest` in %, 1 decimal; null without a base above 0. */
export function changePercent(latest: string, base: string | null): string | null {
  if (base === null || new Decimal(base).lte(0)) return null
  const pct = new Decimal(latest).minus(base).div(base).times(100).toDecimalPlaces(1)
  return pct.isZero() ? '0.0' : pct.toFixed(1)
}

/** Spent ÷ budget in %, 1 decimal; null for a budget of 0. */
export function usedPercent(spent: string, budget: string): string | null {
  if (new Decimal(budget).lte(0)) return null
  return new Decimal(spent).div(budget).times(100).toDecimalPlaces(1).toFixed(1)
}

/**
 * Only when spent is above budget: by how much and by what % of the budget ("₦28,000,000 over ·
 * +5.1%", question 14). Never a negative variance.
 */
export function overBy(
  spent: string,
  budget: string,
): { amount: string; percent: string | null } | null {
  const over = new Decimal(spent).minus(budget)
  if (over.lte(0)) return null
  return { amount: toMoneyString(over), percent: changePercent(spent, budget) }
}

/** Budget − spent; negative once over. */
export function remaining(budget: string, spent: string): string {
  return toMoneyString(new Decimal(budget).minus(spent))
}

/**
 * Sums over the projects the MD's tile counts: all of them, and those with a BoQ. SQL computes
 * these exactly in one bounded query (numeric sums); completionFromSums finishes in Decimal.
 */
export type CompletionSums = {
  /** Projects counted. */
  n: number
  /** Σ % over all of them. */
  sumPercent: string
  /** Projects with a budget above 0. */
  nWithBudget: number
  /** Σ budget over those. */
  sumBudget: string
  /** Σ % over those. */
  sumPercentWithBudget: string
  /** Σ (% × budget) over those. */
  sumPercentBudget: string
}

/**
 * The MD's *Project completion* (question 6): Σ(% × budget) ÷ Σ budget, where a project without
 * a BoQ weighs the average budget B ÷ k of those with one; with no BoQ anywhere, the plain mean.
 * Multiplied through by k so it stays exact: (k·Σp·b + Σp₀·B) ÷ (n·B).
 */
export function completionFromSums(s: CompletionSums): {
  percent: string | null
  weightedBy: 'budget' | 'default'
} {
  if (s.n === 0) return { percent: null, weightedBy: 'default' }
  const budget = new Decimal(s.sumBudget)
  if (s.nWithBudget === 0 || budget.lte(0)) {
    return {
      percent: new Decimal(s.sumPercent).div(s.n).toDecimalPlaces(2).toFixed(2),
      weightedBy: 'default',
    }
  }
  const withoutBoq = new Decimal(s.sumPercent).minus(s.sumPercentWithBudget)
  const top = new Decimal(s.nWithBudget).times(s.sumPercentBudget).plus(withoutBoq.times(budget))
  const percent = top.div(budget.times(s.n)).toDecimalPlaces(2).toFixed(2)
  return { percent, weightedBy: 'budget' }
}

/** completionFromSums over a plain list (tests, and the seed's stated figure). */
export function projectCompletion(projects: readonly { percent: string; budget: string }[]): {
  percent: string | null
  weightedBy: 'budget' | 'default'
} {
  let sumPercent = ZERO
  let sumBudget = ZERO
  let sumPercentBudget = ZERO
  let sumPercentWithBudget = ZERO
  let nWithBudget = 0
  for (const p of projects) {
    sumPercent = sumPercent.plus(p.percent)
    if (new Decimal(p.budget).gt(0)) {
      nWithBudget += 1
      sumBudget = sumBudget.plus(p.budget)
      sumPercentBudget = sumPercentBudget.plus(new Decimal(p.percent).times(p.budget))
      sumPercentWithBudget = sumPercentWithBudget.plus(p.percent)
    }
  }
  return completionFromSums({
    n: projects.length,
    sumPercent: sumPercent.toString(),
    nWithBudget,
    sumBudget: sumBudget.toString(),
    sumPercentWithBudget: sumPercentWithBudget.toString(),
    sumPercentBudget: sumPercentBudget.toString(),
  })
}
