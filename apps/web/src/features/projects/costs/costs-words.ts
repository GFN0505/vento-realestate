import { PHASE_LABELS, type ProjectPhase } from '@vento/shared'
import { compactNaira, differs, isPositive, naira, signedNaira } from './money-words'

/*
 * The BoQ and Budget vs actual tabs' words (spec UI copy, plan §9). Plain functions, so the
 * tests read exactly what people do.
 */

export const COSTS_COPY = {
  addItem: 'Add item',
  boqEmpty: "No BoQ yet. Import the QS's Excel file or add items.",
  boqEmptyByHand:
    "No BoQ yet. Add the items from the QS's bill of quantities to set each phase's budget.",
  importBoq: 'Import BoQ',
  importHistory: 'Import history',
  boqFilteredEmpty: 'No items match this search.',
  boqLoadError: "The BoQ couldn't load. Check your connection and try again.",
  searchItems: 'Search items',
  budgetEmpty: "No budget yet. Import a BoQ to set each phase's budget.",
  budgetEmptyByHand: 'No budget yet. Add BoQ items to set each phase’s budget.',
  goToBoq: 'Go to BoQ',
  budgetLoadError: "Budget vs actual couldn't load. Check your connection and try again.",
  costsFromNone:
    'No spending yet. Committed and actual costs come from purchase orders and deliveries, and the bars fill once purchasing is set up.',
  noSpendYet: 'No spending yet. Bars fill as deliveries are recorded.',
  noBudget: 'No budget set',
  baselineBanner:
    'This project started construction before it had a BoQ. When the BoQ is complete, keep it as the original budget.',
  baselineAsk: 'Ask an owner or admin to keep it as the original budget.',
  keepBaseline: 'Keep as original budget',
  baselineKept: 'Original budget kept',
  atTodayWhy:
    'Linked items priced at their material’s latest rate, minus the BoQ amount. Shown only: the BoQ never changes on its own.',
} as const

/** "612 items", "1 item". */
export const itemCount = (n: number) => `${n.toLocaleString('en-NG')} ${n === 1 ? 'item' : 'items'}`

/** "Revised from ₦3,050,000,000" when the budget moved since it was kept, else null. */
export function revisedFrom(budget: string, original: string | null): string | null {
  return original !== null && differs(budget, original) ? `Revised from ${naira(original)}` : null
}

/** The compact form for facts: "Revised from ₦3.05bn". */
export function revisedFromCompact(budget: string, original: string | null): string | null {
  return original !== null && differs(budget, original)
    ? `Revised from ${compactNaira(original)}`
    : null
}

/** "At today's rates: +₦38,400,000", or null when no linked item has moved. */
export function atTodayLine(amount: string): string | null {
  return differs(amount, '0') ? `At today's rates: ${signedNaira(amount)}` : null
}

/** "₦28,000,000 over · +5.1%" (question 14): only when over, never a negative variance. */
export function overWords(over: { amount: string; percent: string | null } | null): string | null {
  if (!over) return null
  return over.percent
    ? `${naira(over.amount)} over · +${over.percent}%`
    : `${naira(over.amount)} over`
}

/** "₦0 of ₦3,100,000,000 · ₦0 committed" (spec UI copy). */
export function spentLine(t: { spent: string; budget: string; committed: string }): string {
  return `${naira(t.spent)} of ${naira(t.budget)} · ${naira(t.committed)} committed`
}

/** "₦3,100,000,000 · 612 items". */
export function boqTotalLine(total: string, count: number): string {
  return `${naira(total)} · ${itemCount(count)}`
}

const listOf = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** "Handover has no BoQ items, so it doesn't count towards progress." (Plan & milestones.) */
export function unweightedNote(phases: readonly ProjectPhase[]): string | null {
  if (phases.length === 0) return null
  const names = listOf(phases.map((p) => PHASE_LABELS[p]))
  return phases.length === 1
    ? `${names} has no BoQ items, so it doesn't count towards progress.`
    : `${names} have no BoQ items, so they don't count towards progress.`
}

/** The confirm's title: "Keep ₦3,100,000,000 as the original budget?" */
export const keepTitle = (total: string) => `Keep ${naira(total)} as the original budget?`

/** Is there a BoQ to speak of? */
export const hasBudget = (total: string) => isPositive(total)
