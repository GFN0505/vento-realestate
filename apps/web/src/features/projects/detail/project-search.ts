import { oneOf, pageParam, uuidParam } from '@/lib/search-params'

/*
 * A project's address: `/projects/<id>?sheet=milestone&milestone=<id>`. Hand-written, not zod
 * (route search validation runs in the entry bundle). Sheets live here so Back closes them.
 */

export const PROJECT_SHEETS = ['edit', 'progress', 'phases', 'milestone', 'parcel'] as const
export type ProjectSheet = (typeof PROJECT_SHEETS)[number]

export type ProjectSearch = {
  /** Phones and tablets: Activity is a tab below the plan; Plan & milestones is the bare address. */
  tab?: 'activity'
  sheet?: ProjectSheet
  /** With `sheet=milestone`: the milestone to edit; absent is Add milestone. */
  milestone?: string
  /** The activity's page (newest first); page 1 is the bare address. */
  page?: number
  /** The top bar's company (the shell's `?entity`). */
  entity?: string
}

export function validateProjectSearch(search: Record<string, unknown>): ProjectSearch {
  const sheet = oneOf(search.sheet, PROJECT_SHEETS)
  return {
    tab: search.tab === 'activity' ? 'activity' : undefined,
    sheet,
    milestone: sheet === 'milestone' ? uuidParam(search.milestone) : undefined,
    page: pageParam(search.page),
  }
}
