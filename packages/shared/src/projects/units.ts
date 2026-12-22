// Units as people read them beside a quantity: "400 bags", "1 bag", "12.5 tonnes", "40 m³".
// BoQ and PO units are typed, so only plain words are made plural; abbreviations and symbols
// stay as typed. No zod and no Decimal, so the phone's light chunks can use it.

/** Abbreviations that never take an "s" (compared lower-case). */
const ABBREVIATIONS = new Set([
  'no',
  'nr',
  'nos',
  'kg',
  'g',
  't',
  'tn',
  'm',
  'lm',
  'sqm',
  'cum',
  'l',
  'ltr',
  'ml',
  'mm',
  'cm',
  'km',
  'ha',
  'hr',
  'hrs',
  'pc',
  'pcs',
  'set',
  'sum',
  'item',
  'ls',
])

/** "bag" → "bags" unless the quantity is exactly 1; abbreviations and symbols stay as typed. */
export function unitFor(unit: string, quantity: string): string {
  const word = unit.trim()
  if (/^0*1(\.0*)?$/.test(quantity.trim())) return word
  if (!/^[a-z]{3,}$/i.test(word) || ABBREVIATIONS.has(word.toLowerCase())) return word
  if (/s$/i.test(word)) return word
  if (/(ch|sh|x|z)$/i.test(word)) return `${word}es`
  return `${word}s`
}
