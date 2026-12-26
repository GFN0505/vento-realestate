import {
  BETWEEN_AGREES,
  type BetweenPair,
  type BetweenSide,
  betweenDiffersText,
  Decimal,
  dueDateText,
  moneyText,
} from '@vento/shared'

/*
 * Between companies' words (Finance slice 5 plan §7). The sentences the server shares (Agrees,
 * Differs by, hidden pairs, untagged balances, not started) are in
 * `packages/shared/src/ledger/words.ts`. "Company", never "entity".
 */

export const BETWEEN_COPY = {
  title: 'Between companies',
  asAt: 'As at',
  loadError: "Between companies couldn't load. Check your connection and try again.",
  pairs: 'Pairs of companies',
  untaggedTitle: 'Not counted in any pair',
  untaggedIntro:
    "These balances don't name the other company, so no pair counts them. Check each against the other company's books by hand.",
  notStartedTitle: 'Not in these figures',
  startBooks: 'Start the books',
  showAll: 'Show all companies',
  cantCompare: "Can't compare yet",
  notStarted: 'Books not started',
  futureDay: 'Pick today or an earlier day.',
} as const

/** Filtered to one company with no pairs: said of that company, not of the whole group. */
export const nothingWithText = (company: string): string =>
  `Nothing owed between ${company} and the other companies as at this day.`

/** Nothing to show, but some pairs are outside the viewer's companies. */
export const NOTHING_VISIBLE = 'Nothing owed between the companies you can see.'
export const nothingVisibleWithText = (company: string): string =>
  `Nothing owed between ${company} and the other companies you can see.`

/** "Pairs with Victoria Gardens Dev. Ltd" above the list when the top bar picks a company. */
export const pairsWithText = (company: string): string => `Pairs with ${company}`

/** "As at 26 Dec 2026". */
export const asAtText = (iso: string): string => `As at ${dueDateText(iso)}`

/** A pair's heading: "Vento Homes Ltd and Victoria Gardens Dev. Ltd". */
export const pairTitle = (p: BetweenPair): string => `${p.a.name} and ${p.b.name}`

/** One side's direction, from its own books: "due from Victoria Gardens Dev. Ltd". */
export function directionText(side: BetweenSide, other: string): string {
  if (!side.started) return 'Books not started'
  const n = new Decimal(side.net)
  if (n.isZero()) return `nothing due to or from ${other}`
  return `${n.isNegative() ? 'due to' : 'due from'} ${other}`
}

/** The side's figure without its sign: "₦570,000,000.00". */
export const amountText = (net: string): string =>
  moneyText(new Decimal(net).abs().toFixed(2), 'NGN')

/**
 * The whole side in one sentence, for the link's accessible name: "Vento Homes Ltd: due from
 * Victoria Gardens Dev. Ltd ₦570,000,000.00".
 */
export function sideText(side: BetweenSide, other: string): string {
  const dir = directionText(side, other)
  return side.started && !new Decimal(side.net).isZero()
    ? `${side.name}: ${dir} ${amountText(side.net)}`
    : `${side.name}: ${dir}`
}

/** The ledger account a side opens: due to when its net is owed, else due from. */
export const sideAccount = (side: BetweenSide): string | null =>
  new Decimal(side.net).isNegative() ? side.accounts.payableId : side.accounts.receivableId

/** *Agrees*, *Differs by ₦2,500,000.00* (without its sign) or *Can't compare yet*. */
export function pairStatus(pair: BetweenPair): {
  tone: 'emerald' | 'amber' | 'slate'
  text: string
} {
  if (pair.state === 'agrees') return { tone: 'emerald', text: BETWEEN_AGREES }
  if (pair.state === 'cant_compare' || pair.difference === null)
    return { tone: 'slate', text: BETWEEN_COPY.cantCompare }
  return { tone: 'amber', text: betweenDiffersText(amountText(pair.difference)) }
}
