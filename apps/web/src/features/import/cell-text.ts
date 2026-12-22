/*
 * A spreadsheet cell as the text the person saw (decision 0033): the server receives text and
 * reads every number itself. Excel keeps numbers as binary doubles and shows them to 15
 * significant digits, so 0.1 + 0.2 shows "0.3": the same here, never "0.30000000000000004".
 */

/** A number as Excel shows it: 15 significant digits, no exponent, trailing zeros gone. */
export function numberText(value: number): string {
  if (!Number.isFinite(value)) return ''
  const rounded = Number(value.toPrecision(15))
  const text = String(rounded)
  return text.includes('e') ? expand(rounded) : text
}

/** 1.5e-7 → "0.00000015", 1.2e21 → "1200000000000000000000": plain digits for the server. */
function expand(value: number): string {
  const [mantissa = '0', exp = '0'] = value.toExponential().split('e')
  const negative = mantissa.startsWith('-')
  const [whole = '0', fraction = ''] = mantissa.replace('-', '').split('.')
  const digits = whole + fraction
  const point = whole.length + Number(exp)
  const out =
    point <= 0
      ? `0.${'0'.repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + '0'.repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`
  return `${negative ? '-' : ''}${out}`
}

/** "2026-11-25" for a date cell: a date in a BoQ is text to the server, never a number. */
function dateText(value: Date): string {
  return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
}

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return numberText(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) return dateText(value)
  return String(value).replace(/\s+/g, ' ').trim()
}
