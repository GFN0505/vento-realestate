import { IMPORT_STEPS } from '@/features/import/import-step-list'
import type { ImportStep } from '@/features/import/step-rules'
import { oneOf, pageParam, uuidParam } from '@/lib/search-params'

/*
 * Import sales register's address: `/sales/import?project=<id>&job=<id>&step=preview&errors=1`.
 * The project is the shell's `?project` (the top bar's filter). The route takes the address as
 * typed and the page reads it through this, in its own chunk (Home's first load stays as it is).
 */

export type RegisterSearch = {
  project?: string
  /** Upload is the bare address. */
  step?: Exclude<ImportStep, 'upload'>
  job?: string
  /** Preview: only rows that need fixing. */
  errors?: true
  page?: number
  /** Import history, open over the page. */
  imports?: true
}

const on = (value: unknown) => ([true, 1, '1'].includes(value as never) ? true : undefined)

export function validateRegisterSearch(search: Record<string, unknown>): RegisterSearch {
  const step = oneOf(search.step, IMPORT_STEPS)
  return {
    project: uuidParam(search.project),
    step: step === 'upload' ? undefined : step,
    job: uuidParam(search.job),
    errors: on(search.errors),
    page: pageParam(search.page),
    imports: on(search.imports),
  }
}
