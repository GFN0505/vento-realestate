import { oneOf, pageParam, textParam } from '@vento/ui/lib/search-params'
import { PO_CHIPS, type PoChip } from '@/features/projects/detail/project-search'

/*
 * The Purchase orders page's address: `/purchase-orders?status=open&q=bua&page=2`. The company
 * and project are the shell's `?entity` and `?project` (decisions 0014 and 0030). Hand-written,
 * not zod: route search validation runs in the entry bundle (bundle-check allows this one file).
 * The chips are the Purchases tab's.
 */

export type PosListSearch = {
  /** All is the bare address. */
  status?: PoChip
  q?: string
  page?: number
}

export function validatePosListSearch(search: Record<string, unknown>): PosListSearch {
  return {
    status: oneOf(search.status, PO_CHIPS),
    q: textParam(search.q, 120),
    page: pageParam(search.page),
  }
}
