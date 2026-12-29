import {
  type Bill,
  type BillDraft,
  type VendorTaxSummary,
  vatRuleMissingOnText,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

type VatRule = BillDraft['vatRule']

export const isDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v)

/**
 * The VAT rule for the bill date as typed. A saved draft carries the rule on its own bill date,
 * and New bill's read carries it on its starting date. Any other date asks `bills.draft` for that
 * date (`onDate`); until it answers, the rule already on screen stands.
 */
export function vatRuleFor(
  draft: BillDraft,
  bill: Bill | undefined,
  billDate: string,
  onDate: { billDate: string; vatRule: VatRule } | undefined,
): VatRule {
  if (bill && bill.billDate === billDate) return bill.vatRule
  if (billDate === draft.billDate) return draft.vatRule
  if (onDate) return onDate.vatRule
  return bill ? bill.vatRule : draft.vatRule
}

/**
 * The VAT rate the form works with, from the rule on the bill date. The server works VAT out
 * again on the bill date when it saves, so a date with no rule is refused there in the same words.
 */
export function billVatFor(
  rule: VatRule,
  vendor: VendorTaxSummary,
  billDate: string,
): { rate: string | null; noVatWords: string; missing: string | null } {
  if (!vendor.vatRegistered) {
    return { rate: null, noVatWords: `No VAT: ${vendor.name} isn't VAT registered.`, missing: null }
  }
  if (rule) return { rate: rule.rate, noVatWords: '', missing: null }
  const day = isDay(billDate) ? formatDate(billDate) : 'this date'
  return {
    rate: null,
    noVatWords: 'No VAT rate for this date yet.',
    missing: vatRuleMissingOnText(day),
  }
}
