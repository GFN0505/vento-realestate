/*
 * Money as BoQ, budget and rates screens say it, read from the API's decimal strings with
 * integer arithmetic on the kobo (BigInt), never floats and no decimal library on the page:
 * "₦3,050,000,000", "₦9,812.50", "+₦38,400,000", and in compact facts "₦3.1bn", "₦930m".
 */

const MINUS = '−'
const grouped = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

type Parsed = { negative: boolean; kobo: bigint }

function parse(amount: string): Parsed {
  const text = amount.trim()
  const negative = text.startsWith('-')
  const [whole = '0', fraction = ''] = text.replace(/^[-+]/, '').split('.')
  const kobo = BigInt(`${whole || '0'}${`${fraction}00`.slice(0, 2)}`)
  return { negative: negative && kobo > BigInt(0), kobo }
}

function full(kobo: bigint): string {
  const naira = kobo / BigInt(100)
  const rest = kobo % BigInt(100)
  const whole = `₦${grouped(naira.toString())}`
  return rest === BigInt(0) ? whole : `${whole}.${rest.toString().padStart(2, '0')}`
}

/** "3050000000.00" → "₦3,050,000,000"; kobo show only when there are some ("₦9,812.50"). */
export function naira(amount: string): string {
  const { negative, kobo } = parse(amount)
  return `${negative ? MINUS : ''}${full(kobo)}`
}

/** "38400000.00" → "+₦38,400,000", "-1200.00" → "−₦1,200", zero → "₦0". */
export function signedNaira(amount: string): string {
  const { negative, kobo } = parse(amount)
  if (kobo === BigInt(0)) return '₦0'
  return `${negative ? MINUS : '+'}${full(kobo)}`
}

const SCALES = [
  { unit: 'bn', kobo: BigInt('100000000000') },
  { unit: 'm', kobo: BigInt('100000000') },
] as const

/**
 * A compact figure for facts and cards: "₦3.1bn", "₦3.05bn", "₦38.4m", "₦930m"; under a million
 * the full amount. Two decimals under 10, one under 100, none above; trailing zeros go. Rounded
 * half up on the kobo.
 */
export function compactNaira(amount: string): string {
  const { negative, kobo } = parse(amount)
  const sign = negative ? MINUS : ''
  // From the largest scale down; a figure that rounds up to 1,000 of one scale moves to the
  // next one ("₦999,950,000" → "₦1bn", never "₦1,000m").
  for (const [i, scale] of SCALES.entries()) {
    if (kobo < scale.kobo) continue
    const above = SCALES[i - 1]
    const shown = scaled(kobo, scale.kobo)
    const [unit, figure] =
      above && shown.head === '1000' ? [above.unit, scaled(kobo, above.kobo)] : [scale.unit, shown]
    return `${sign}₦${grouped(figure.head)}${figure.tail ? `.${figure.tail}` : ''}${unit}`
  }
  return `${sign}${full(kobo)}`
}

/** Two decimals under 10, one under 100, none above; trailing zeros go. Rounded half up. */
function scaled(kobo: bigint, unit: bigint): { head: string; tail: string } {
  const whole = kobo / unit
  const places = whole < BigInt(10) ? 2 : whole < BigInt(100) ? 1 : 0
  const step = unit / BigInt(10 ** places)
  const rounded = (kobo + step / BigInt(2)) / step
  const text = rounded.toString().padStart(places + 1, '0')
  return {
    head: text.slice(0, text.length - places),
    tail: text.slice(text.length - places).replace(/0+$/, ''),
  }
}

/** Compares two amounts on the kobo: -1, 0 or 1. */
export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const x = parse(a)
  const y = parse(b)
  const kx = x.negative ? -x.kobo : x.kobo
  const ky = y.negative ? -y.kobo : y.kobo
  return kx < ky ? -1 : kx > ky ? 1 : 0
}

/** Whole naira, rounded half up on the kobo: "8598.75" → "₦8,599" (an average rate, N8). */
export function wholeNaira(amount: string): string {
  const { negative, kobo } = parse(amount)
  const hundred = BigInt(100)
  const naira = (kobo + hundred / BigInt(2)) / hundred
  return `${negative && naira > BigInt(0) ? MINUS : ''}₦${grouped(naira.toString())}`
}

/** Is the amount above zero? ("0.00", "-5.00" are not.) */
export function isPositive(amount: string): boolean {
  const { negative, kobo } = parse(amount)
  return !negative && kobo > BigInt(0)
}

/** Do two amounts differ? Compared on the kobo, so "3100000000.00" equals "3100000000". */
export function differs(a: string, b: string): boolean {
  const x = parse(a)
  const y = parse(b)
  return x.kobo !== y.kobo || x.negative !== y.negative
}

export type Change = {
  text: string
  tone: 'rose' | 'emerald' | null
  direction: 'up' | 'down' | 'none'
}

/**
 * A price change in words, never colour alone: "↑ 14.0%" (rose: dearer), "↓ 2.1%" (emerald),
 * "No change". From the API's 1-decimal % ("13.9", "-2.1", "0.0").
 */
export function changeWords(percent: string): Change {
  const value = percent.replace(/^-/, '')
  if (/^0+(\.0+)?$/.test(value)) return { text: 'No change', tone: null, direction: 'none' }
  return percent.startsWith('-')
    ? { text: `↓ ${value}%`, tone: 'emerald', direction: 'down' }
    : { text: `↑ ${value}%`, tone: 'rose', direction: 'up' }
}

/** "13.9" → "+13.9%", "-5.3" → "−5.3%", "0.0" → "0.0%": the rates table's vs BoQ. */
export function signedPercent(percent: string): string {
  if (/^-?0+(\.0+)?$/.test(percent)) return `${percent.replace(/^-/, '')}%`
  return percent.startsWith('-') ? `${MINUS}${percent.slice(1)}%` : `+${percent}%`
}
