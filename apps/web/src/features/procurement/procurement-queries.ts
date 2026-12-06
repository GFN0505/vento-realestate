import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { PoListFilter } from '@vento/shared'
import { orpc } from '@/lib/orpc'

/*
 * Requests' and purchase orders' reads (slice 4 PR 5), shared by the Purchases tab, the request
 * sheets, the PO pages, the vendor profile and ⌘K. No zod and no copy here: the PO route's
 * loader imports it.
 */

const STALE_MS = 30_000
export const PO_APPROVE = 'projects.po.approve'
export const REQUESTS_PAGE_SIZE = 10
export const POS_PAGE_SIZE = 10

/** Open first (by needed-by), then the rest: the latest `count` (10, then **Show more**). */
export function requestsListQuery(projectId: string, count = REQUESTS_PAGE_SIZE) {
  return orpc.projects.requests.list.queryOptions({
    input: { projectId, page: 1, pageSize: Math.min(count, 100) },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function requestQuery(id: string) {
  return orpc.projects.requests.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function posListQuery(input: {
  projectId?: string
  vendorId?: string
  status?: PoListFilter
  search?: string
  page: number
  pageSize?: number
}) {
  return orpc.projects.po.list.queryOptions({
    input: { pageSize: POS_PAGE_SIZE, ...input },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function poQuery(id: string) {
  return orpc.projects.po.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

/**
 * After any request or PO write: both lists, every PO and request, the project (its committed
 * cost and archive rule), its BoQ (*Used*, quantity left) and budget, Home, the vendors' open POs.
 */
export function invalidateProcurement(queryClient: QueryClient): void {
  for (const queryKey of [
    orpc.projects.requests.key(),
    orpc.projects.po.key(),
    orpc.projects.get.key(),
    orpc.projects.activity.key(),
    orpc.projects.boq.key(),
    orpc.projects.budget.key(),
    orpc.projects.home.key(),
    orpc.projects.vendors.key(),
    // An issued or cancelled PO adds or withdraws `po` rates.
    orpc.projects.materials.key(),
    orpc.projects.rates.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

/**
 * Who would approve this PO at this total (`approvals.preview`, the PO's company from the
 * record): the approval line and whether the button reads **Send for approval** or **Issue PO**.
 * `subject` is the PO once it's drafted, else its project.
 */
export function poPreviewQuery(
  subject: { type: 'purchase_order' | 'project'; id: string },
  total: string,
) {
  return orpc.approvals.preview.queryOptions({
    input: { actionKey: PO_APPROVE, subject, ngnAmount: total },
    staleTime: STALE_MS,
    retry: 1,
  })
}
