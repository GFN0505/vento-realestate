import { Decimal } from '../common/decimal'
import { MONTHS } from '../common/nigeria'
import type { Currency } from '../common/schemas'

// Words the schedule's messages and the plan step share, so the browser and the server say the
// same thing. Money always with its currency and kobo (ux-writing rule 5); never via a float.

export const CURRENCY_SYMBOLS: Readonly<Record<Currency, string>> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
}

/** "25500000" → "₦25,500,000.00"; "2450" in GBP → "£2,450.00". */
export function moneyText(amount: string | Decimal, currency: Currency): string {
  const value = new Decimal(amount)
  const sign = value.isNegative() && !value.isZero() ? '−' : ''
  const [whole = '0', minor = '00'] = value.abs().toFixed(2).split('.')
  return `${sign}${CURRENCY_SYMBOLS[currency]}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${minor}`
}

const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3))

/** "2026-12-14" → "14 Dec 2026". */
export function dueDateText(isoDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay)
  if (!m) return isoDay
  return `${Number(m[3])} ${SHORT_MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}

/** "30.00" → "30%", "12.50" → "12.5%", "-5.00" → "−5%". */
export function planPercentText(percent: string): string {
  const value = new Decimal(percent)
  const sign = value.isNegative() && !value.isZero() ? '−' : ''
  return `${sign}${value.abs().toString()}%`
}

/** The template's price change as the list and plan cards show it: "5% off", "+12%", null at 0. */
export function priceChangeWords(percent: string): string | null {
  const value = new Decimal(percent)
  if (value.isZero()) return null
  return value.isNegative() ? `${value.abs().toString()}% off` : `+${value.toString()}%`
}

/**
 * A template's Projects cell: "All projects", the names, and "+2 other projects" for chosen
 * projects outside the viewer's access (never named).
 */
export function templateProjectsText(t: {
  allProjects: boolean
  projects: readonly { name: string }[]
  hiddenProjects: number
}): string {
  if (t.allProjects) return 'All projects'
  const names = t.projects.map((p) => p.name).join(', ')
  if (t.hiddenProjects === 0) return names
  const other = `${t.hiddenProjects} other ${t.hiddenProjects === 1 ? 'project' : 'projects'}`
  return names ? `${names} +${other}` : other.charAt(0).toUpperCase() + other.slice(1)
}
