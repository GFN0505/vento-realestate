import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type BillsSearch, validateBillsSearch } from './bills-search'

/*
 * Bills' reads (Finance slice 8 plan §7), shared by the list, a bill, New bill, the PO page and
 * ⌘K. No copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const BILLS_PAGE_SIZE = 50

type Shell = { entity?: string }

export function billsListInput(search: BillsSearch & Shell) {
  return {
    page: search.page ?? 1,
    pageSize: BILLS_PAGE_SIZE,
    chip: search.chip ?? ('to_pay' as const),
    search: search.q,
    vendorId: search.vendor,
    projectId: search.project,
    entityId: uuidParam(search.entity),
  }
}

export function billsListQuery(input: ReturnType<typeof billsListInput>) {
  return orpc.finance.bills.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function billQuery(id: string) {
  return orpc.finance.bills.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

/**
 * New bill's one read: the company's books, the vendor, its POs and the picked PO's goods. With a
 * bill date, its VAT rule is the one on that date (the key holds the date).
 */
export function billDraftQuery(input: {
  entityId?: string
  vendorId?: string
  po?: string
  billDate?: string
  /** Editing a draft: the server leaves its own old-books lines out of what's left. */
  billId?: string
}) {
  return orpc.finance.bills.draft.queryOptions({
    input: {
      entityId: input.entityId,
      vendorId: input.vendorId,
      purchaseOrderId: input.po,
      billDate: input.billDate,
      billId: input.billId,
    },
    staleTime: 0,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** A draft's PO goods, leaving the draft's own takes out (they're the form's to change). */
export function unbilledQuery(purchaseOrderId: string, excludeBillId?: string) {
  return orpc.finance.bills.unbilled.queryOptions({
    input: { purchaseOrderId, excludeBillId },
    staleTime: 0,
    retry: 1,
  })
}

export function vendorTaxQuery(vendorId: string) {
  return orpc.finance.vendorTax.get.queryOptions({
    input: { vendorId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/**
 * Everything a bill changes: bills, the overview's You owe, the ledger, the PO's Billed tile and
 * the approvals that name it.
 */
export function invalidateBills(queryClient: QueryClient) {
  for (const queryKey of [
    orpc.finance.key(),
    orpc.accounting.key(),
    orpc.projects.po.key(),
    orpc.approvals.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

export function prefetchBills(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  void queryClient.prefetchQuery(
    billsListQuery(billsListInput({ ...validateBillsSearch(search), entity: shell.entity })),
  )
}

export function prefetchBill(queryClient: QueryClient, id: string) {
  void queryClient.prefetchQuery(billQuery(id))
}
