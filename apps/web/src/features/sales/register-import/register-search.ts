import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'
import { IMPORT_STEPS } from '@/features/import/import-step-list'
import type { ImportStep } from '@/features/import/step-rules'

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

type Place = { pathname: string; search: unknown }

const param = (place: Place, key: string) => (place.search as Record<string, unknown>)[key]

/**
 * Mid-import, these leave the import (and ask first): another page, or another project or
 * company in the top bar (the job belongs to this project). Steps, pages and the history don't.
 */
export function leavesImport(current: Place, next: Place): boolean {
  return (
    current.pathname !== next.pathname ||
    param(current, 'project') !== param(next, 'project') ||
    param(current, 'entity') !== param(next, 'entity')
  )
}

/** Another project's import starts clean: the job, step and preview page were this project's. */
export const FRESH_START = {
  job: undefined,
  step: undefined,
  page: undefined,
  errors: undefined,
} as const
