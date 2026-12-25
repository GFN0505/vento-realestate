import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * A project's address: `/projects/<id>?sheet=milestone&milestone=<id>`. Hand-written, not zod
 * (route search validation runs in the entry bundle). Sheets live here so Back closes them.
 */

export const PROJECT_SHEETS = ['edit', 'progress', 'phases', 'milestone', 'parcel'] as const
export type ProjectSheet = (typeof PROJECT_SHEETS)[number]

/**
 * Site diary and Issues arrive with `projects.site_diary` (slice 2), BoQ and Budget vs actual
 * with `projects.costs` (slice 3), Purchases with `projects.procurement` (slice 4), Units with
 * Sales (Sales slice 1).
 */
export const PROJECT_TABS = [
  'activity',
  'diary',
  'issues',
  'boq',
  'budget',
  'purchases',
  'units',
] as const
export type ProjectTab = 'plan' | (typeof PROJECT_TABS)[number]

const DIARY_FILTERS = ['delays', 'issues', 'mine'] as const
const ISSUE_STATUSES = ['resolved', 'all'] as const
const ISSUE_TYPES = ['safety', 'quality', 'other'] as const
/** Purchases: the purchase orders' chip (All is the bare address). */
export const PO_CHIPS = ['waiting', 'open', 'received', 'closed'] as const
export type PoChip = (typeof PO_CHIPS)[number]

export type ProjectSearch = {
  /** Plan & milestones is the bare address; Activity is a tab below 1024 px only. */
  tab?: (typeof PROJECT_TABS)[number]
  sheet?: ProjectSheet
  /** With `sheet=milestone`: the milestone to edit; absent is Add milestone. */
  milestone?: string
  /** The activity's page (newest first); page 1 is the bare address. */
  page?: number
  /** An Ask answer's link: land on Activity once it loads, then dropped (Ask brick 2). */
  activity?: 1
  /** Site diary: an entry's sheet over the feed. */
  entry?: string
  /** Issues: an issue's sheet over the list. */
  issue?: string
  /** Site diary's chip (All is the bare address). */
  filter?: (typeof DIARY_FILTERS)[number]
  /** Issues' chip (Open is the bare address). */
  status?: (typeof ISSUE_STATUSES)[number]
  type?: (typeof ISSUE_TYPES)[number]
  /** The diary's, issues', BoQ's or POs' page, apart from the activity's (both on desktop). */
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
  /** Purchases: the purchase orders' chip (All is the bare address). */
  pos?: PoChip
  /** Purchases: Request materials (`new`) or a request's sheet. */
  request?: string
  /** Units: a unit's sheet over the grid. */
  unit?: string
  /** Units: Add units, Edit unit (with `unit`), the price sheet, or the import history. */
  units?: 'add' | 'edit' | 'price-sheet' | 'imports'
  /** The top bar's company (the shell's `?entity`). */
  entity?: string
}

export function validateProjectSearch(search: Record<string, unknown>): ProjectSearch {
  const sheet = oneOf(search.sheet, PROJECT_SHEETS)
  const tab = oneOf(search.tab, PROJECT_TABS)
  const diary = tab === 'diary'
  const issues = tab === 'issues'
  const boq = tab === 'boq'
  const purchases = tab === 'purchases'
  const units = tab === 'units'
  const unit = units ? uuidParam(search.unit) : undefined
  const unitsSheet = units
    ? oneOf(search.units, ['add', 'edit', 'price-sheet', 'imports'] as const)
    : undefined
  const yes = (value: unknown) => [true, 1, '1'].includes(value as never)
  return {
    tab,
    sheet,
    milestone: sheet === 'milestone' ? uuidParam(search.milestone) : undefined,
    page: pageParam(search.page),
    activity: search.activity === 1 || search.activity === '1' ? 1 : undefined,
    entry: diary || issues ? uuidParam(search.entry) : undefined,
    issue: issues ? uuidParam(search.issue) : undefined,
    filter: diary ? oneOf(search.filter, DIARY_FILTERS) : undefined,
    status: issues ? oneOf(search.status, ISSUE_STATUSES) : undefined,
    pos: purchases ? oneOf(search.pos, PO_CHIPS) : undefined,
    type: issues ? oneOf(search.type, ISSUE_TYPES) : undefined,
    listPage: diary || issues || boq || purchases ? pageParam(search.listPage) : undefined,
    phase: boq ? uuidParam(search.phase) : undefined,
    q: boq ? textParam(search.q, 80) : undefined,
    item: boq ? (search.item === 'new' ? 'new' : uuidParam(search.item)) : undefined,
    imports: boq && yes(search.imports) ? true : undefined,
    supersede: tab === 'budget' && yes(search.supersede) ? true : undefined,
    request: purchases ? (search.request === 'new' ? 'new' : uuidParam(search.request)) : undefined,
    unit,
    units: unitsSheet === 'edit' && !unit ? undefined : unitsSheet,
  }
}
