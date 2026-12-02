import { oneOf, pageParam, textParam, uuidParam } from '@/lib/search-params'

/*
 * A project's address: `/projects/<id>?sheet=milestone&milestone=<id>`. Hand-written, not zod
 * (route search validation runs in the entry bundle). Sheets live here so Back closes them.
 */

export const PROJECT_SHEETS = ['edit', 'progress', 'phases', 'milestone', 'parcel'] as const
export type ProjectSheet = (typeof PROJECT_SHEETS)[number]

/** Site diary and Issues arrive with `projects.site_diary` (slice 2), BoQ and Budget vs actual with `projects.costs` (slice 3). */
export const PROJECT_TABS = ['activity', 'diary', 'issues', 'boq', 'budget'] as const
export type ProjectTab = 'plan' | (typeof PROJECT_TABS)[number]

const DIARY_FILTERS = ['delays', 'issues', 'mine'] as const
const ISSUE_STATUSES = ['resolved', 'all'] as const
const ISSUE_TYPES = ['safety', 'quality', 'other'] as const

export type ProjectSearch = {
  /** Plan & milestones is the bare address; Activity is a tab below 1024 px only. */
  tab?: (typeof PROJECT_TABS)[number]
  sheet?: ProjectSheet
  /** With `sheet=milestone`: the milestone to edit; absent is Add milestone. */
  milestone?: string
  /** The activity's page (newest first); page 1 is the bare address. */
  page?: number
  /** Site diary: an entry's sheet over the feed. */
  entry?: string
  /** Issues: an issue's sheet over the list. */
  issue?: string
  /** Site diary's chip (All is the bare address). */
  filter?: (typeof DIARY_FILTERS)[number]
  /** Issues' chip (Open is the bare address). */
  status?: (typeof ISSUE_STATUSES)[number]
  type?: (typeof ISSUE_TYPES)[number]
  /** The diary's, the issues' or the BoQ's page, apart from the activity's (both show on desktop). */
  listPage?: number
  /** BoQ: a phase's chip (All is the bare address). */
  phase?: string
  /** BoQ: the item search. */
  q?: string
  /** BoQ: an item's sheet, or `new` for Add item. */
  item?: string
  /** BoQ: the import history sheet. */
  imports?: true
  /** Budget vs actual: the owner's Supersede original budget dialog (decision 0038). */
  supersede?: true
  /** The top bar's company (the shell's `?entity`). */
  entity?: string
}

export function validateProjectSearch(search: Record<string, unknown>): ProjectSearch {
  const sheet = oneOf(search.sheet, PROJECT_SHEETS)
  const tab = oneOf(search.tab, PROJECT_TABS)
  const diary = tab === 'diary'
  const issues = tab === 'issues'
  const boq = tab === 'boq'
  const yes = (value: unknown) => [true, 1, '1'].includes(value as never)
  return {
    tab,
    sheet,
    milestone: sheet === 'milestone' ? uuidParam(search.milestone) : undefined,
    page: pageParam(search.page),
    entry: diary || issues ? uuidParam(search.entry) : undefined,
    issue: issues ? uuidParam(search.issue) : undefined,
    filter: diary ? oneOf(search.filter, DIARY_FILTERS) : undefined,
    status: issues ? oneOf(search.status, ISSUE_STATUSES) : undefined,
    type: issues ? oneOf(search.type, ISSUE_TYPES) : undefined,
    listPage: diary || issues || boq ? pageParam(search.listPage) : undefined,
    phase: boq ? uuidParam(search.phase) : undefined,
    q: boq ? textParam(search.q, 80) : undefined,
    item: boq ? (search.item === 'new' ? 'new' : uuidParam(search.item)) : undefined,
    imports: boq && yes(search.imports) ? true : undefined,
    supersede: tab === 'budget' && yes(search.supersede) ? true : undefined,
  }
}
