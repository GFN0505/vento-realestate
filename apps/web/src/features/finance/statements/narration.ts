/*
 * A payer's name out of a bank narration, to start Find buyer from (plan §7 line sheet): "NIP/
 * ADEBAYO T/PAYMENT" → "ADEBAYO T", "TRF ADAEZE OKONK SUB-0142" → "ADAEZE OKONK". Only a
 * starting point the person edits: the bank's own text is shown beside it.
 */

/** Words banks add around the payer's name. */
const NOISE = new Set([
  'TRF',
  'TRANSFER',
  'NIP',
  'FRM',
  'FROM',
  'TO',
  'FT',
  'IFO',
  'BO',
  'PAYMENT',
  'PAYMT',
  'PMT',
  'PYMT',
  'REF',
  'CR',
  'DR',
  'MOB',
  'USSD',
  'POS',
  'WEB',
  'INWARD',
  'OUTWARD',
  'VIA',
  'BY',
  'FOR',
  'HSE',
  'HOUSE',
  'DEP',
  'CASH',
  'SUB',
])

export function nameFromNarration(narration: string): string {
  const words = narration
    .toUpperCase()
    .split(/[\s/|,:;*-]+/)
    .filter((w) => w.length > 0 && !/\d/.test(w) && !NOISE.has(w.replace(/\.$/, '')))
  return words.slice(0, 3).join(' ')
}
