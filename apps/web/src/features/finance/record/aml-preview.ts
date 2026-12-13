import { Decimal, type HoldReason, moneyText, type ReceiptDraft } from '@vento/shared'

/*
 * The AML hold, worked out as the server's `cashHold` (apps/api/src/modules/payments/aml-cash.ts)
 * will decide it, from the draft's facts, so the warning before recording matches what happens:
 * - `cash_limit`: this receipt alone reaches the limit for the buyer's kind on the day received
 *   (or no rule covers that day);
 * - `structuring`: the buyer's counted cash that day, with this receipt, reaches it;
 * - `fx_rate`: foreign cash whose rate is more than the tolerance off the sale's rate.
 * Foreign cash is measured in naira at the higher of the typed and the sale's rate. The server
 * decides again under its locks; this only warns.
 */

export type HoldFacts = {
  method: string
  /** "5000000.00", or null until there's an amount. */
  amount: string | null
  receivedOn: string
  /** The typed rate for a foreign plan, or null. */
  rate: string | null
}

type Aml = ReceiptDraft['aml']

/** The limit in force on `day`, or null when no version covers it. */
export function limitOn(aml: Aml, day: string): string | null {
  const rule = aml.cashLimits.find((r) => r.from <= day && (r.to === null || r.to > day))
  return rule?.limitNgn ?? null
}

const RATE = /^\d{1,12}(\.\d{1,6})?$/

/** The naira the hold measures: at the higher of the typed and the sale's rate. */
export function holdNgn(aml: Aml, amount: string, rate: string | null): string | null {
  if (rate === null) return amount
  const typed = RATE.test(rate) ? new Decimal(rate) : null
  const sale = aml.saleRate ? new Decimal(aml.saleRate) : null
  const higher = typed && sale ? Decimal.max(typed, sale) : (typed ?? sale)
  return higher ? new Decimal(amount).times(higher).toFixed(2) : null
}

function rateOff(aml: Aml, rate: string | null): boolean {
  if (!rate || !RATE.test(rate) || !aml.saleRate || aml.fxTolerancePercent === null) return false
  const sale = new Decimal(aml.saleRate)
  if (sale.lte(0)) return true
  return new Decimal(rate).minus(sale).abs().div(sale).times(100).gt(aml.fxTolerancePercent)
}

/** Why the server will hold this receipt, or null. */
export function holdReasonOf(d: ReceiptDraft, f: HoldFacts): HoldReason | null {
  if (f.method !== 'cash' || !f.amount) return null
  const limit = limitOn(d.aml, f.receivedOn)
  if (limit === null) return 'cash_limit'
  const ngn = holdNgn(d.aml, f.amount, d.currency === 'NGN' ? null : f.rate)
  if (ngn === null) return null
  if (new Decimal(ngn).gte(limit)) return 'cash_limit'
  const before = d.aml.cashByDay.find((c) => c.day === f.receivedOn)?.ngn ?? '0'
  if (new Decimal(before).plus(ngn).gte(limit)) return 'structuring'
  if (d.currency !== 'NGN' && rateOff(d.aml, f.rate)) return 'fx_rate'
  return null
}

const short = (ngn: string) => moneyText(ngn, 'NGN').replace(/\.00$/, '')

/** The warning before recording, in the buyer's terms; the money still counts. */
export function holdNotice(d: ReceiptDraft, f: HoldFacts, reason: HoldReason): string {
  const first = d.subscription.buyerName.trim().split(/\s+/)[0] ?? d.subscription.buyerName
  const after = `It counts on what ${first} has paid now; the receipt goes out once someone else with Compliance access clears it.`
  const limit = limitOn(d.aml, f.receivedOn)
  if (reason === 'cash_limit') {
    const what = limit ? `Cash of ${short(limit)} or more` : 'Every cash receipt'
    return `${what} is held for AML review. ${after}`
  }
  if (reason === 'structuring') {
    const before = d.aml.cashByDay.find((c) => c.day === f.receivedOn)?.ngn ?? '0'
    return `${first} already paid ${short(before)} in cash that day; with this it reaches ${limit ? short(limit) : 'the limit'}, so it's held for AML review. ${after}`
  }
  const sale = d.aml.saleRate ? `₦${groupedRate(d.aml.saleRate)}` : 'rate'
  const off = d.aml.fxTolerancePercent ? new Decimal(d.aml.fxTolerancePercent).toFixed() : ''
  return `This rate is more than ${off}% off the sale's ${sale}, so the cash is held for AML review. ${after}`
}

/** "1960.000000" → "1,960"; "1960.25" → "1,960.25". Decimal only, never a float. */
export function groupedRate(rate: string): string {
  const [whole = '', fraction] = new Decimal(rate).toFixed().split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction ? `${grouped}.${fraction}` : grouped
}
