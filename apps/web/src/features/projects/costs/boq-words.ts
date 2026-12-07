import { type BoqItemRow, unitFor } from '@vento/shared'
import { type Change, changeWords, naira } from './money-words'

/** "18400.000" → "18,400", "2.500" → "2.5": a quantity as the QS writes it. */
export function quantityText(quantity: string): string {
  const [whole = '0', fraction = ''] = quantity.split('.')
  const kept = fraction.replace(/0+$/, '')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return kept ? `${grouped}.${kept}` : grouped
}

/** "1,200 bags", "1 bag", "40 m³": a quantity and its unit as people say them (units.ts). */
export const amountText = (quantity: string, unit: string) =>
  `${quantityText(quantity)} ${unitFor(unit, quantity)}`

/** "18,400 bags × ₦8,600": the phone card's working line. */
export const workingLine = (item: Pick<BoqItemRow, 'quantity' | 'unit' | 'rate'>) =>
  `${amountText(item.quantity, item.unit)} × ${naira(item.rate)}`

/**
 * *Used* (slice 4): goods accepted against the item, "1,200 of 18,400 bags · 7%"; null without
 * purchasing (the API sends `used: null`), so the column stays away.
 */
export function usedText(item: Pick<BoqItemRow, 'used' | 'quantity' | 'unit'>): string | null {
  if (!item.used) return null
  const pct = Math.round(Number(item.used.percent))
  return `${quantityText(item.used.quantity)} of ${amountText(item.quantity, item.unit)} · ${pct}%`
}

export type RateNews = { latest: string; change: Change; text: string }

/**
 * The linked material's latest price against this item's BoQ rate: "₦9,800 · ↑ 14.0% since
 * BoQ". Shown, never applied. null without a link or a latest price.
 */
export function rateNews(item: Pick<BoqItemRow, 'material'>): RateNews | null {
  const m = item.material
  if (!m?.latest || m.changePercent === null) return null
  const change = changeWords(m.changePercent)
  const latest = naira(m.latest.rate)
  const text =
    change.direction === 'none'
      ? `${latest} · no change since BoQ`
      : `${latest} · ${change.text} since BoQ`
  return { latest, change, text }
}

/** Under the description: specification, ref, area and material, whichever there are. */
export function itemDetails(item: BoqItemRow): string {
  return [
    item.specification,
    item.itemRef && `Ref ${item.itemRef}`,
    item.area?.name,
    item.material && `Material: ${item.material.name}`,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
}
