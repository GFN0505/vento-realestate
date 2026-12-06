/*
 * Quantities are 3-decimal text from the API ("2000.000"). The pages subtract them in whole
 * milli-units (BigInt), never floats and without a decimal library, as the money words do.
 */

const milli = (q: string): bigint => {
  const negative = q.startsWith('-')
  const [whole = '0', fraction = ''] = q.replace(/^[-+]/, '').split('.')
  const value = BigInt(`${whole || '0'}${`${fraction}000`.slice(0, 3)}`)
  return negative ? -value : value
}

const text = (m: bigint): string => {
  const negative = m < BigInt(0)
  const abs = negative ? -m : m
  const s = abs.toString().padStart(4, '0')
  return `${negative ? '-' : ''}${s.slice(0, -3)}.${s.slice(-3)}`
}

/** a − b, as 3-decimal text: what arrived on a line is its quantity − what's left. */
export function minusQuantity(a: string, b: string): string {
  return text(milli(a) - milli(b))
}

/** Is the quantity above zero? */
export function hasQuantity(q: string): boolean {
  return milli(q) > BigInt(0)
}

/** Is `a` more than `b`? (A request for more than the BoQ has left.) */
export function moreThan(a: string, b: string): boolean {
  return milli(a) > milli(b)
}
