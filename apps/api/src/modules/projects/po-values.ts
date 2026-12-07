import { displayQuantity, lineAmount, poTotals, unitFor } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { badRequest } from '@/lib/errors'
import { formatNaira } from '@/lib/format'
import { ruleOn } from '@/platform/statutory'

// A PO's money (plan §2): each line's amount rounded half up at the kobo, the subtotal their sum,
// VAT from the `vat.standard_rate` rule in force on the PO date (only for a VAT-registered
// vendor), and the total. Decimal throughout; the table's checks hold the same sums.

export type PoMoney = {
  subtotal: string
  vatAmount: string
  total: string
  /** The rule used and its value; both null without VAT. */
  vatRuleId: string | null
  vatRate: string | null
}

/**
 * The PO's money on `poDate`. CONFLICT `vat_rule_missing` when the vendor is VAT registered and
 * no rule covers the day (platform data missing); BAD_REQUEST `amount_too_large` when the
 * subtotal or total wouldn't fit numeric(14,2) (security L2: never a 500).
 */
export async function priceLines(
  db: DbOrTx,
  lines: readonly { quantity: string; rate: string }[],
  vatRegistered: boolean,
  poDate: string,
): Promise<PoMoney> {
  const rule = vatRegistered ? await ruleOn(db, 'vat.standard_rate', poDate) : null
  const totals = totalsOrRefuse(lines, rule?.value ?? null)
  return { ...totals, vatRuleId: rule?.id ?? null, vatRate: rule?.value ?? null }
}

const AMOUNT_TOO_LARGE =
  'This PO adds up to more than ₦999,999,999,999.99. Split it into smaller POs.'

function totalsOrRefuse(
  lines: readonly { quantity: string; rate: string }[],
  vatRate: string | null,
): ReturnType<typeof poTotals> {
  try {
    return poTotals(lines, vatRate)
  } catch (error) {
    if (error instanceof RangeError) throw badRequest('amount_too_large', AMOUNT_TOO_LARGE)
    throw error
  }
}

/** "18400.000" → "18,400"; "12.500" → "12.5". */
export function quantityWords(value: string): string {
  const [whole = '', fraction = ''] = displayQuantity(value).split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''}`
}

/** "2,000 bags · Cement 42.5R × ₦9,800 = ₦19,600,000": a line as the audit and approvers read it. */
export function lineWords(l: {
  description: string
  unit: string
  quantity: string
  rate: string
}): string {
  return `${quantityWords(l.quantity)} ${unitFor(l.unit, l.quantity)} · ${l.description} × ${formatNaira(l.rate)} = ${formatNaira(lineAmount(l.quantity, l.rate))}`
}

/** "2,000 bags · Cement 42.5R", for queues and titles. */
export function lineSummary(l: { description: string; unit: string; quantity: string }): string {
  return `${quantityWords(l.quantity)} ${unitFor(l.unit, l.quantity)} · ${l.description}`
}

/** "7.5000" → "7.5%". */
export function vatWords(rate: string): string {
  return `${rate.replace(/\.?0+$/, '')}%`
}
