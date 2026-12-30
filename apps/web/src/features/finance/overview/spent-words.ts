import { Decimal, moneyText, type SpentTile } from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'
import type { CompanyLine, TileWords } from './overview-words'

/*
 * Spent this month (Finance slice 9, plan §7): cash out on bills, from the ledger. A month whose
 * reversals are more than its payments reads below zero, and says so in words, never a bare minus.
 */

export const SPENT_COPY = {
  name: 'Spent this month',
  nothing: 'Nothing paid on bills this month.',
  moreReversed: 'More reversed than paid this month',
} as const

const n = (count: number) => count.toLocaleString('en-NG')
const figure = (amount: string) => ({
  short: compactNaira(amount),
  exact: new Decimal(amount).isNegative()
    ? `${moneyText(new Decimal(amount).abs(), 'NGN')} more reversed than paid`
    : moneyText(amount, 'NGN'),
})

/**
 * "₦61.2m" · "14 payments · last month ₦48m" · "₦1.2m WHT kept back". Nothing yet: "Nothing paid
 * on bills this month." with last month beside it. Below zero: "−₦13.4m" · "More reversed than
 * paid this month · last month ₦48m".
 */
export function spentWords(tile: SpentTile): TileWords {
  const amount = new Decimal(tile.amountNgn)
  const last = `last month ${compactNaira(tile.lastMonthNgn)}`
  const wht = new Decimal(tile.whtNgn)
  const kept = wht.gt(0) ? [`${compactNaira(tile.whtNgn)} WHT kept back`] : []
  if (amount.isZero() && tile.count === 0) {
    const lastLine = `${last.charAt(0).toUpperCase()}${last.slice(1)}`
    return { value: figure('0.00'), lines: [SPENT_COPY.nothing, lastLine], empty: true }
  }
  const lead = amount.isNegative()
    ? SPENT_COPY.moreReversed
    : `${n(tile.count)} ${tile.count === 1 ? 'payment' : 'payments'}`
  return { value: figure(tile.amountNgn), lines: [`${lead} · ${last}`, ...kept], empty: false }
}

/** Under All companies: each company's spend, largest first (the server's order). */
export function spentByCompany(tile: SpentTile): CompanyLine[] {
  return tile.perCompany.map((c) => ({ key: c.entityId, name: c.name, value: figure(c.amountNgn) }))
}
