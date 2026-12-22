import { getRouteApi } from '@tanstack/react-router'
import { useOverlayHistory } from '@/lib/overlay-history'
import type { ProjectSearch, ProjectSheet, ProjectTab } from './project-search'

const route = getRouteApi('/_app/_shell/projects/$projectId')

/** The tab's lists start again from their first page and chip. */
const LIST_RESET = {
  entry: undefined,
  issue: undefined,
  filter: undefined,
  status: undefined,
  type: undefined,
  listPage: undefined,
  phase: undefined,
  q: undefined,
  item: undefined,
  imports: undefined,
  supersede: undefined,
  request: undefined,
  pos: undefined,
  unit: undefined,
  units: undefined,
} satisfies Partial<ProjectSearch>

/** The project page's moves through its address: sheets, tabs, the lists and the activity page. */
export function useProjectAddress() {
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: ProjectSearch) => ProjectSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    openSheet: (sheet: ProjectSheet, milestone?: string) =>
      overlay.opened(go((prev) => ({ ...prev, sheet, milestone }))),
    closeSheet: () =>
      overlay.close(
        () => void go((prev) => ({ ...prev, sheet: undefined, milestone: undefined }), true),
      ),
    tab: (tab: ProjectTab) =>
      void go((prev) => ({ ...prev, ...LIST_RESET, tab: tab === 'plan' ? undefined : tab }), true),
    activityPage: (page: number) =>
      void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    /** A chip or the kind: the list starts again at page 1 (replacing, as filters do). */
    listFilter: (patch: Pick<ProjectSearch, 'filter' | 'status' | 'type'>) =>
      void go((prev) => ({ ...prev, ...patch, listPage: undefined }), true),
    listPage: (page: number, replace = false) =>
      void go((prev) => ({ ...prev, listPage: page > 1 ? page : undefined }), replace),
    /** An entry's sheet over the feed (or over Issues, from an issue's Open entry). */
    openEntry: (entry: string) =>
      overlay.opened(go((prev) => ({ ...prev, issue: undefined, entry }))),
    closeEntry: () => overlay.close(() => void go((prev) => ({ ...prev, entry: undefined }), true)),
    openIssue: (issue: string) => overlay.opened(go((prev) => ({ ...prev, issue }))),
    closeIssue: () => overlay.close(() => void go((prev) => ({ ...prev, issue: undefined }), true)),
    /** BoQ: a phase's chip or the search; the list starts again at page 1. */
    boqFilter: (patch: Pick<ProjectSearch, 'phase' | 'q'>) =>
      void go((prev) => ({ ...prev, ...patch, listPage: undefined }), true),
    /** BoQ: an item's sheet, or `new` for Add item. */
    openItem: (item: string) => overlay.opened(go((prev) => ({ ...prev, tab: 'boq', item }))),
    closeItem: () => overlay.close(() => void go((prev) => ({ ...prev, item: undefined }), true)),
    /** BoQ: the import history sheet. */
    openImports: () => overlay.opened(go((prev) => ({ ...prev, tab: 'boq', imports: true }))),
    closeImports: () =>
      overlay.close(() => void go((prev) => ({ ...prev, imports: undefined }), true)),
    /** Budget vs actual: Supersede original budget (owners). */
    openSupersede: () =>
      overlay.opened(go((prev) => ({ ...prev, tab: 'budget', supersede: true }))),
    closeSupersede: () =>
      overlay.close(() => void go((prev) => ({ ...prev, supersede: undefined }), true)),
    /** Purchases: a PO chip; the list starts again at page 1. */
    poFilter: (pos: ProjectSearch['pos']) =>
      void go((prev) => ({ ...prev, pos, listPage: undefined }), true),
    /** Purchases: Request materials (`new`) or a request's sheet, over the tab. */
    openRequest: (request: string) =>
      overlay.opened(go((prev) => ({ ...prev, tab: 'purchases', request }))),
    /** A request just sent replaces Request materials, so Back doesn't reopen an empty form. */
    showRequest: (request: string) =>
      void go((prev) => ({ ...prev, tab: 'purchases', request }), true),
    closeRequest: () =>
      overlay.close(() => void go((prev) => ({ ...prev, request: undefined }), true)),
    /** Units (Sales): a unit's sheet over the grid. */
    openUnit: (unit: string) =>
      overlay.opened(go((prev) => ({ ...prev, tab: 'units', unit, units: undefined }))),
    closeUnit: () => overlay.close(() => void go((prev) => ({ ...prev, unit: undefined }), true)),
    /** Units: Add units over the grid. */
    openAddUnits: () => overlay.opened(go((prev) => ({ ...prev, tab: 'units', units: 'add' }))),
    /** Units: the project's price sheet over the grid. */
    openPriceSheet: () =>
      overlay.opened(go((prev) => ({ ...prev, tab: 'units', units: 'price-sheet' }))),
    /** Units: the project's sales register imports over the grid. */
    openUnitsImports: () =>
      overlay.opened(go((prev) => ({ ...prev, tab: 'units', units: 'imports' }))),
    /** Edit from the unit sheet takes its place; closing it shows the unit again. */
    editUnit: (unit: string) =>
      overlay.replaced(go((prev) => ({ ...prev, tab: 'units', unit, units: 'edit' }), true)),
    closeUnitsSheet: () =>
      overlay.close(() => void go((prev) => ({ ...prev, units: undefined }), true)),
    closeEditUnit: () => void go((prev) => ({ ...prev, units: undefined }), true),
  }
}

export type ProjectAddress = ReturnType<typeof useProjectAddress>
