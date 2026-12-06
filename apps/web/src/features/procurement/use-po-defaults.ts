import { useQuery } from '@tanstack/react-query'
import type { PoDetail } from '@vento/shared'
import { vendorQuery } from '@/features/vendors/vendors-queries'
import { orpc } from '@/lib/orpc'
import {
  formTotals,
  NO_DEFAULTS,
  type PoDefaults,
  type PoForm,
  ratesFor,
  suggestLines,
} from './po-values'
import { poPreviewQuery } from './procurement-queries'
import { approvalLine } from './use-po-send'

/**
 * What the form's null fields follow, and what its totals add up to (plan §9): rates from
 * `po.suggest` (this vendor's last → the library → the BoQ), matched to lines by their BoQ item
 * or material, with the vendors who priced them, the project's last site contact and today's
 * VAT rate; the vendor's default payment terms; then who approves at the total with VAT.
 * While a new suggestion is on its way the old one prices nothing (`fetching` holds submit).
 */
export function usePoDefaults(projectId: string, po: PoDetail | undefined, form: PoForm) {
  const asked = suggestLines(form.lines)
  const suggest = useQuery({
    ...orpc.projects.po.suggest.queryOptions({
      input: { projectId, vendorId: form.vendor?.id, lines: asked },
      staleTime: 30_000,
      retry: 1,
    }),
    placeholderData: (prev) => prev,
  })
  const terms = useQuery({ ...vendorQuery(form.vendor?.id ?? ''), enabled: form.vendor !== null })
  const fresh = suggest.data && !suggest.isPlaceholderData ? suggest.data : null
  const defaults: PoDefaults = {
    ...NO_DEFAULTS,
    rates: ratesFor(form.lines, asked, fresh?.lines ?? null),
    lastDeliverTo: suggest.data?.lastDeliverTo ?? null,
    paymentTerms: terms.data?.paymentTerms ?? null,
  }

  // Today's VAT rule from the server; a saved draft of this vendor already carries its own.
  const vatRate =
    form.vendor?.vatRegistered === true
      ? po?.vat && po.vendor.id === form.vendor.id
        ? po.vat.rate
        : (suggest.data?.vatRate ?? null)
      : null
  const totals = formTotals(form, defaults, vatRate)
  const preview = useQuery({
    ...poPreviewQuery(
      po ? { type: 'purchase_order', id: po.id } : { type: 'project', id: projectId },
      totals.total,
    ),
    enabled: totals.complete,
    placeholderData: (prev) => prev,
  })
  return {
    defaults,
    vendors: suggest.data?.vendors ?? [],
    vatRate,
    /** Registered for VAT but no rule covers today: the server says so on save. */
    vatOnSave: form.vendor?.vatRegistered === true && vatRate === null && suggest.isSuccess,
    totals,
    /** Rates or who approves are still being worked out: submit waits. */
    fetching: suggest.isFetching || (totals.complete && preview.isFetching),
    needed: preview.data?.needed === true,
    approval: totals.complete ? approvalLine(preview.data) : null,
  }
}
