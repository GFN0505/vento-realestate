import {
  MATERIAL_GROUP_LABELS,
  type MaterialDetail,
  type MaterialRow,
  RATE_SOURCE_LABELS,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import {
  changeWords,
  compareMoney,
  differs,
  naira,
  signedPercent,
  wholeNaira,
} from '@/features/projects/costs/money-words'
import { RATES_GROUPS } from './rates-search'

export { naira }

/** The BoQ rate on the rates page is a quantity-weighted average: whole naira, "avg ₦8,599". */
export const boqAverage = (rate: string) => `avg ${wholeNaira(rate)}`

/** Material rates' words (spec UI copy, plan §9). */
export const RATES_COPY = {
  title: 'Material rates',
  subtitle: 'Latest price paid or quoted against each BoQ rate.',
  addQuote: 'Add quote',
  search: 'Search materials',
  empty: 'No materials yet. Add a quote to start your rates library.',
  filteredEmpty: 'No materials match these filters.',
  archivedEmpty: 'No archived materials.',
  loadError: "Material rates couldn't load. Check your connection and try again.",
  clearFilters: 'Clear filters',
} as const

export type RatesChip = 'all' | (typeof RATES_GROUPS)[number] | 'archived'

export const RATES_CHIPS: readonly { value: RatesChip; label: string }[] = [
  { value: 'all', label: 'All' },
  ...RATES_GROUPS.map((g) => ({ value: g, label: MATERIAL_GROUP_LABELS[g] })),
  { value: 'archived', label: 'Archived' },
]

/** Who the latest price came from: the supplier, or "Entered" for a price checked by hand. */
export function sourceName(latest: MaterialRow['latest']): string {
  if (!latest) return 'No price yet'
  return latest.source === 'manual'
    ? RATE_SOURCE_LABELS.manual
    : (latest.supplierName ?? RATE_SOURCE_LABELS[latest.source])
}

/** "BUA Distributors · 25 Nov 2026" for a quote, "Entered · 18 Nov 2026" for a price checked by hand. */
export function sourceLine(latest: MaterialRow['latest']): string {
  if (!latest) return 'No price yet'
  return `${sourceName(latest)} · ${formatDate(latest.rateOn)}`
}

/** vs BoQ: "↑ 14.0%" in rose (dearer), "↓ 5.3%" in emerald, with words for screen readers. */
export function vsBoq(percent: string | null): {
  text: string
  tone: 'rose' | 'emerald' | null
  words: string
} {
  if (percent === null) return { text: '—', tone: null, words: 'No BoQ items linked' }
  const change = changeWords(percent)
  const words =
    change.direction === 'up'
      ? ' above the BoQ rate'
      : change.direction === 'down'
        ? ' below the BoQ rate'
        : ' the same as the BoQ rate'
  return {
    text: change.direction === 'none' ? signedPercent(percent) : change.text,
    tone: change.tone,
    words,
  }
}

/** The 6-month line in words, for screen readers (the drawing is hidden from them). */
export function trendWords(history: MaterialRow['history']): string {
  const first = history[0]
  const last = history.at(-1)
  if (!first || !last) return 'No prices in the last 6 months'
  if (history.length === 1) return `One price in 6 months: ${naira(last.rate)}`
  if (!differs(first.rate, last.rate)) return `Steady at ${naira(last.rate)} over 6 months`
  const rising = compareMoney(last.rate, first.rate) > 0
  return `${rising ? 'Rising' : 'Falling'} from ${naira(first.rate)} to ${naira(last.rate)} over 6 months`
}

type Effect = MaterialDetail['effect'][number]

/** "₦22,080,000 over BoQ at today's rate", "₦1,200,000 under BoQ…", "At the BoQ rate". */
export function effectWords(effect: Effect): string {
  if (effect.difference === null) return 'No price yet'
  if (!differs(effect.difference, '0')) return 'At the BoQ rate'
  const under = effect.difference.startsWith('-')
  const amount = naira(effect.difference.replace(/^-/, ''))
  return `${amount} ${under ? 'under' : 'over'} BoQ at today's rate`
}

/** "per bag", the unit beside a rate. */
export const perUnit = (unit: string) => `per ${unit}`
