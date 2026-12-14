import { APPLICATION_CHIPS, APPLICATION_LIST_SORTS, type ApplicationChip } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@/lib/search-params'

/*
 * Sales → Buyers → Applications' address (Sales slice 4 plan §8):
 * `/sales/applications?chip=to_review&q=adaeze` and `?sheet=send&unit=…` (or `&type=…`, `&plan=…`)
 * for the Send application form sheet, opened from Buyers, a unit's ⋯ or ⌘K. The company and
 * project are the shell's `?entity` and `?project`. Hand-written, values spelt out, and read in
 * the page's own chunk: the route takes the address as typed, so none of this reaches Home's
 * first load. The API checks them again.
 */

export type ApplicationsChip = ApplicationChip
type Sort = (typeof APPLICATION_LIST_SORTS)[number]
/** Newest sent is the bare address, so `sent` never appears in it. */
const ADDRESS_SORTS = APPLICATION_LIST_SORTS.filter((s): s is Exclude<Sort, 'sent'> => s !== 'sent')

export type ApplicationsSearch = {
  chip?: ApplicationsChip
  q?: string
  /** Newest sent first is the bare address. */
  sort?: Exclude<Sort, 'sent'>
  dir?: 'asc' | 'desc'
  page?: number
  /** **Send application form**. */
  sheet?: 'send'
  /** What the prospect is considering, named by the page that opened the sheet. */
  unit?: string
  type?: string
  plan?: string
}

export function validateApplicationsSearch(search: Record<string, unknown>): ApplicationsSearch {
  const sheet = oneOf(search.sheet, ['send'] as const)
  const unit = sheet ? uuidParam(search.unit) : undefined
  return {
    chip: oneOf(search.chip, APPLICATION_CHIPS),
    q: textParam(search.q, 60),
    sort: oneOf(search.sort, ADDRESS_SORTS),
    dir: oneOf(search.dir, ['asc', 'desc'] as const),
    page: pageParam(search.page),
    sheet,
    unit,
    // A unit or a type, never both: the unit wins.
    type: sheet && !unit ? uuidParam(search.type) : undefined,
    plan: sheet ? uuidParam(search.plan) : undefined,
  }
}
