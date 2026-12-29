import { useQuery } from '@tanstack/react-query'
import type { Bill, BillDraft, VendorTaxSummary } from '@vento/shared'
import { billVatFor, isDay, vatRuleFor } from './bill-vat'
import { billDraftQuery } from './bills-queries'

/**
 * The form's VAT for the bill date the user typed: the rule on that date from `bills.draft`
 * (keyed by the date), so the live footer matches what saving works out.
 */
export function useBillVat(
  draft: BillDraft,
  vendor: VendorTaxSummary,
  bill: Bill | undefined,
  billDate: string,
) {
  const known = (bill && bill.billDate === billDate) || billDate === draft.billDate
  const read = useQuery({
    ...billDraftQuery({ entityId: draft.entityId, vendorId: vendor.id, billDate }),
    enabled: vendor.vatRegistered && isDay(billDate) && !known,
  })
  const onDate =
    read.data && !read.isPlaceholderData ? { billDate, vatRule: read.data.vatRule } : undefined
  return billVatFor(vatRuleFor(draft, bill, billDate, onDate), vendor, billDate)
}
