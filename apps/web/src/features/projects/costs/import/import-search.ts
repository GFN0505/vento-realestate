import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'
import { IMPORT_STEPS } from '@/features/import/import-step-list'
import type { ImportStep } from '@/features/import/step-rules'

/*
 * The Import BoQ page's address: `/projects/<id>/import-boq?job=<id>&step=preview&errors=1`.
 * The route takes it as typed; the page reads it through this, in its own chunk (Home's first
 * load stays lean). The staged job is in the address, so a reload or Back keeps it.
 */

export type { ImportStep }
export { IMPORT_STEPS }

export type ImportSearch = {
  /** Upload is the bare address. */
  step?: Exclude<ImportStep, 'upload'>
  job?: string
  /** Preview: only rows that need fixing. */
  errors?: true
  page?: number
  /** Import history, open over the page (the way out of "3 imports waiting"). */
  imports?: true
  /**
   * An approver reading a waiting import's rows, read-only, from its approval request (decision
   * 0038): the request's id, for the way back; the import is `job`.
   */
  review?: string
}

export function validateImportSearch(search: Record<string, unknown>): ImportSearch {
  const step = oneOf(search.step, IMPORT_STEPS)
  return {
    step: step === 'upload' ? undefined : step,
    job: uuidParam(search.job),
    errors: [true, 1, '1'].includes(search.errors as never) ? true : undefined,
    page: pageParam(search.page),
    imports: [true, 1, '1'].includes(search.imports as never) ? true : undefined,
    review: uuidParam(search.review),
  }
}
