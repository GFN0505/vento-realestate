import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { PoListFilter } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import type { PosListSearch } from './pos-list-search'

/*
 * Requests' and purchase orders' reads (slice 4 PR 5), shared by the Purchases tab, the request
 * sheets, the PO pages, the vendor profile and ⌘K. No zod and no copy here: the PO route's
 * loader imports it.
 */

const STALE_MS = 30_000
export const PO_APPROVE = 'projects.po.approve'
export const REQUESTS_PAGE_SIZE = 10
export const POS_PAGE_SIZE = 10
/** The organization-wide Purchase orders page. */
export const POS_LIST_PAGE_SIZE = 25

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
  entityId?: string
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

/**
 * The Purchase orders page's read from its address: its chip, search and page, and the top bar's
 * company and project (the server intersects both with the viewer's scope). The same for the
 * route's loader and the page, so they share one cache entry.
 */
export function posPageInput(search: PosListSearch & { entity?: string; project?: string }) {
  return {
    projectId: uuidParam(search.project),
    entityId: uuidParam(search.entity),
    status: search.status,
    search: search.q,
    page: search.page ?? 1,
    pageSize: POS_LIST_PAGE_SIZE,
  }
}

/**
 * The Purchase orders page's line under the title, for the top bar's company and project only
 * (not the chip or search): every PO in view, or the late ones ("7 purchase orders · 3 late").
 */
export function posCountQuery(scope: { projectId?: string; entityId?: string }, late = false) {
  return orpc.projects.po.list.queryOptions({
    input: { ...scope, status: late ? 'late' : undefined, page: 1, pageSize: 1 },
    staleTime: STALE_MS,
    retry: 1,
    select: (data) => data.total,
  })
}

/** The list and the line's two counts, side by side (never one after another). */
export function prefetchPosList(
  queryClient: QueryClient,
  search: PosListSearch & { entity?: string; project?: string },
): void {
  const input = posPageInput(search)
  void queryClient.prefetchQuery(posListQuery(input))
  const scope = { projectId: input.projectId, entityId: input.entityId }
  for (const late of [false, true]) void queryClient.prefetchQuery(posCountQuery(scope, late))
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
