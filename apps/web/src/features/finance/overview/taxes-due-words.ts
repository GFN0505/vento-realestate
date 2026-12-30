import { Decimal, dueDateText, moneyText, type TaxesDueTile } from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'
import type { CompanyLine, TileWords } from './overview-words'

/*
 * Taxes due next (Finance slice 10 plan §7, the overview): WHT to the NRS and state IRSs, the
 * next due first. Overdue reads rose and says since when; nothing left says when it was last
 * remitted. Short figures as the other tiles ("₦892,000", "₦1.2m"), with the exact amount spoken.
 */

export const TAXES_DUE_COPY = {
  name: 'Taxes due next',
  nothing: 'Nothing to remit.',
} as const

const figure = (amount: string) => ({
  short: compactNaira(amount),
  exact: moneyText(amount, 'NGN'),
})
export type TaxesDueWords = TileWords & { alerts: string[] }

/**
 * "₦892,000" · "WHT to NRS by 21 Jan 2027" · "₦40,000 more due later". Overdue (always first) reads rose:
 * "WHT to NRS overdue since 21 Dec 2026", and "₦1.2m overdue in all" when more than one period
 * is. Nothing left: "Nothing to remit." · "Last remitted 15 Jan 2027".
 */
export function taxesDueWords(tile: TaxesDueTile): TaxesDueWords {
  const { next } = tile
  if (!next) {
    return {
      value: figure('0.00'),
      lines: [
        TAXES_DUE_COPY.nothing,
        ...(tile.lastRemittedOn ? [`Last remitted ${dueDateText(tile.lastRemittedOn)}`] : []),
      ],
      alerts: [],
      empty: true,
    }
  }
  const lines: string[] = []
  const alerts: string[] = []
  const what = `WHT to ${next.authorityLabel}`
  if (next.overdue && next.dueOn) alerts.push(`${what} overdue since ${dueDateText(next.dueOn)}`)
  else
    lines.push(next.dueOn ? `${what} by ${dueDateText(next.dueOn)}` : `${what}, due date not set`)
  if (tile.overdueCount > 1) alerts.push(`${compactNaira(tile.overdueNgn)} overdue in all`)
  // What else is left that isn't overdue yet (`moreNgn` is everything but `next`).
  const overdueRest = next.overdue
    ? new Decimal(tile.overdueNgn).minus(next.amountNgn)
    : new Decimal(0)
  const later = new Decimal(tile.moreNgn).minus(overdueRest)
  if (later.gt(0)) lines.push(`${compactNaira(later.toFixed(2))} more due later`)
  return { value: figure(next.amountNgn), lines, alerts, empty: false }
}

/** Under All companies: what each company has left. */
export function taxesDueByCompany(tile: TaxesDueTile): CompanyLine[] {
  return tile.perCompany.map((c) => ({ key: c.entityId, name: c.name, value: figure(c.leftNgn) }))
}
