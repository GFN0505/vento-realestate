import { fromMilli, toMilli } from '@vento/shared'

/*
 * Quantities on the receive form (slice 4): typed text to whole thousandths and back, and work
 * certified as a percent, in integers (BigInt where a product could pass 2^53). No decimal.js:
 * the form's chunk is precached and must stay small (plan §8).
 */

const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/
/** Commas only as thousands separators: "1,200" is a quantity, "2,5" is not 25. */
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d{1,3})?$/

/** Typed text as whole thousandths ("1,200" → 1200000), or null when it isn't a quantity. */
export function parseMilli(text: string): number | null {
  const typed = text.trim()
  if (typed === '') return 0
  if (!typed.includes(',')) return QUANTITY.test(typed) ? toMilli(typed) : null
  const plain = typed.replace(/,/g, '')
  return GROUPED.test(typed) && QUANTITY.test(plain) ? toMilli(plain) : null
}

/** Whole thousandths as people type them: 400000 → "400", 12500 → "12.5". */
export function plainQuantity(milli: number): string {
  const [whole = '0', fraction = ''] = fromMilli(milli).split('.')
  const kept = fraction.replace(/0+$/, '')
  return kept ? `${whole}.${kept}` : whole
}

/** "1,200" or "12.5": a quantity as people read it. */
export function quantityWords(milli: number): string {
  const [whole = '0', fraction = ''] = plainQuantity(milli).split('.')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction ? `.${fraction}` : ''}`
}

/**
 * Work certified as a share of the line's ordered quantity: quantity × percent ÷ 100 to three
 * decimals, rounded half up, in BigInt so a large quantity can't lose a digit. Null when the
 * percent isn't 0–100 with up to three decimals.
 */
export function percentToMilli(quantity: string, percent: string): number | null {
  const typed = percent.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(typed)) return null
  const share = BigInt(toMilli(typed))
  if (share > BigInt(100_000)) return null
  const scaled = BigInt(toMilli(quantity)) * share
  const whole = scaled / BigInt(100_000)
  const rest = scaled % BigInt(100_000)
  return Number(rest * BigInt(2) >= BigInt(100_000) ? whole + BigInt(1) : whole)
}

/** The share of the ordered quantity a quantity is, to one decimal: "40" or "12.5". */
export function milliToPercent(quantity: string, milli: number): string {
  const ordered = toMilli(quantity)
  if (ordered === 0) return '0'
  const tenths = Math.round((milli * 1000) / ordered)
  return tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1)
}
