import { auditDateText, displayQuantity } from '@vento/shared'

// Words on documents: "₦21,070,000.00" (kobo always, as receipts and POs print them),
// "2,000", "6 Dec 2026". Decimal strings in, never floats.

const group = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export function nairaText(amount: string): string {
  const [whole = '0', fraction = '00'] = amount.split('.')
  return `₦${group(whole)}.${fraction.padEnd(2, '0').slice(0, 2)}`
}

export function quantityText(value: string): string {
  const [whole = '', fraction = ''] = displayQuantity(value).split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${group(whole)}${kept ? `.${kept}` : ''}`
}

export function dateText(day: string): string {
  return auditDateText(day)
}

/** "7.5000" → "7.5". */
export function percentText(rate: string): string {
  return rate.includes('.') ? rate.replace(/\.?0+$/, '') : rate
}

/** "1960.000000" → "1,960"; "1960.125000" → "1,960.125". Every stored decimal kept, none rounded. */
export function fxRateText(rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${group(whole)}${kept ? `.${kept}` : ''}`
}
