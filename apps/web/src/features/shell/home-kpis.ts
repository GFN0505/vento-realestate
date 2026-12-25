import type { FeatureKey, PermissionModule, SystemRoleKey } from '@vento/shared'
import { can } from '@/lib/permissions'
import type { KpiGlyphName } from './kpi-glyphs'
import { canViewModule, type NavAccess } from './nav'

/*
 * Home's four numbers per role, from the role-home boards (ExecutiveHome, HomeLand, HomePM,
 * HomeSales, HomeFinance, HomeHR, HomeFM). Each belongs to the module that will feed it; until
 * that module ships the tile shows "—" and says which module brings it. A tile shows only where
 * its module's entry does: the organization has it and the role can view it (decision 12).
 */

/** A tile whose module has shipped its number; the module's own (lazy) code fills it in. */
export type LiveKpi =
  | 'land_titles'
  | 'land_encumbrances'
  | 'projects_progress'
  | 'projects_completion'
  | 'projects_on_site'
  | 'projects_issues'
  | 'projects_pos'
  | 'sales_units_available'
  | 'sales_sold_month'
  | 'sales_offers'
  | 'sales_booked'
  | 'sales_overdue'
  | 'finance_overdue'
  | 'finance_collected'
  | 'finance_cash'

export type HomeKpi = {
  label: string
  icon: KpiGlyphName
  module: PermissionModule
  live?: LiveKpi
  /** A feature it needs beside its module's (Overdue: payments' ageing, `finance`). */
  flag?: FeatureKey
}

const SALES_BOOKED: HomeKpi = {
  label: 'Sales booked',
  icon: 'key-round',
  module: 'sales',
  live: 'sales_booked',
}

/** Sales slice 7: overdue in naira, from payments' ageing (Sales and the MD). */
// Sales slice 7 (question 12): counted receipts this Lagos month, with "% of what fell due".
const COLLECTED: HomeKpi = {
  label: 'Collected this month',
  icon: 'hand-coins',
  module: 'finance',
  live: 'finance_collected',
}

const OVERDUE: HomeKpi = {
  label: 'Overdue',
  icon: 'calendar-clock',
  module: 'sales',
  live: 'sales_overdue',
  flag: 'finance',
}

const EXECUTIVE: readonly HomeKpi[] = [
  // Spec question 16: replaces *Cash across companies* (Finance's later number).
  {
    label: 'Project completion',
    icon: 'gauge',
    module: 'projects',
    live: 'projects_completion',
  },
  COLLECTED,
  OVERDUE,
  // Sales slice 3: value activated this year with units sold of all (the MD's tile).
  SALES_BOOKED,
]

export const HOME_KPIS: Record<SystemRoleKey, readonly HomeKpi[]> = {
  owner: EXECUTIVE,
  admin: EXECUTIVE,
  viewer: EXECUTIVE,
  land_legal: [
    { label: 'Titles in progress', icon: 'scroll-text', module: 'land', live: 'land_titles' },
    {
      label: 'Encumbrances blocking sales',
      icon: 'shield-alert',
      module: 'land',
      live: 'land_encumbrances',
    },
    { label: 'Contracts for legal review', icon: 'file-search', module: 'documents' },
    { label: 'Deeds to prepare', icon: 'file-pen', module: 'documents' },
  ],
  project_manager: [
    { label: 'Project progress', icon: 'gauge', module: 'projects', live: 'projects_progress' },
    { label: 'On site today', icon: 'hard-hat', module: 'projects', live: 'projects_on_site' },
    { label: 'POs in approval', icon: 'clipboard-check', module: 'projects', live: 'projects_pos' },
    { label: 'Open issues', icon: 'triangle-alert', module: 'projects', live: 'projects_issues' },
  ],
  // The Sales spec's set: *Units available* from slice 1, *Sold this month* and *Offers waiting*
  // from slice 3, and *Overdue* (slice 7) fourth; without `finance` *Sales booked* takes its place.
  sales: [
    { label: 'Sold this month', icon: 'trending-up', module: 'sales', live: 'sales_sold_month' },
    {
      label: 'Units available',
      icon: 'building-2',
      module: 'sales',
      live: 'sales_units_available',
    },
    { label: 'Offers waiting', icon: 'file-pen', module: 'sales', live: 'sales_offers' },
    OVERDUE,
    SALES_BOOKED,
  ],
  finance: [
    // Finance slice 4 (owner Q6): live from the ledger; without it the placeholder below stays.
    {
      label: 'Cash, all companies',
      icon: 'landmark',
      module: 'finance',
      live: 'finance_cash',
      flag: 'finance.ledger',
    },
    { label: 'Cash, all companies', icon: 'landmark', module: 'finance' },
    // Sales slice 7: *Overdue* (payments' ageing) holds *Bank lines to match*'s place until slice 8.
    { label: 'Overdue', icon: 'calendar-clock', module: 'finance', live: 'finance_overdue' },
    { label: 'Receipts held for AML', icon: 'shield-alert', module: 'compliance' },
    // PR 7 review: Collected this month takes Month-end close's place until close ships.
    COLLECTED,
  ],
  hr: [
    { label: 'Payroll this month', icon: 'banknote', module: 'hr' },
    { label: 'Leave requests', icon: 'plane', module: 'hr' },
    { label: 'Memberships expiring', icon: 'id-card', module: 'hr' },
    { label: 'On leave today', icon: 'calendar-days', module: 'hr' },
  ],
  facility: [
    { label: 'Open requests', icon: 'wrench', module: 'facility' },
    { label: 'Diesel in tank', icon: 'fuel', module: 'facility' },
    { label: 'Service charge collected', icon: 'receipt', module: 'facility' },
    { label: 'PPM due this week', icon: 'calendar-clock', module: 'facility' },
  ],
}

const TILES = 4

/**
 * The role's four tiles. Any whose module isn't shown are dropped and the row is
 * topped up from the other role sets it can view, so every Home reads the same way: four tiles.
 * Custom roles start from the executive set.
 */
export function homeKpis(access: NavAccess, roleKey: SystemRoleKey | null): HomeKpi[] {
  const own = roleKey ? HOME_KPIS[roleKey] : EXECUTIVE
  const candidates = [own, EXECUTIVE, ...Object.values(HOME_KPIS)].flat()
  const picked: HomeKpi[] = []
  for (const kpi of candidates) {
    if (picked.length === TILES) break
    if (!canViewModule(access, kpi.module)) continue
    if (kpi.flag && !access.features.has(kpi.flag)) continue
    if (picked.some((p) => p.label === kpi.label)) continue
    picked.push(kpi)
  }
  return picked
}

/**
 * The modules Home's numbers still wait for, in tile order: any module with a tile that isn't live
 * yet (Finance's *Cash* while its *Overdue* is live). The note's words (kpi-note.tsx) load lazily;
 * this test stays here so Home keeps the note's line from the first paint.
 */
export function waitingModules(kpis: readonly HomeKpi[]): PermissionModule[] {
  return [...new Set(kpis.filter((k) => !k.live).map((k) => k.module))]
}

export type HomeAccess = NavAccess & { roleKey: SystemRoleKey | null }

const executive = (access: HomeAccess) => access.roleKey === 'owner' || access.roleKey === 'admin'

/** Land & legal's queue, panels and phone upload: only with Land & title shown. */
export function showsLandSection(access: HomeAccess): boolean {
  return access.roleKey === 'land_legal' && canViewModule(access, 'land')
}

/**
 * Projects' part of Home: the project manager's queue and *Milestones next 30 days* (slice 1
 * plan §7), or the executives' *Budget variance* with BoQ and budget (slice 3 plan §8).
 */
export function showsProjectsSection(access: HomeAccess): boolean {
  const role = access.roleKey
  return (
    canViewModule(access, 'projects') &&
    (role === 'project_manager' ||
      ((role === 'owner' || role === 'admin' || role === 'viewer') &&
        access.features.has('projects.costs')))
  )
}

/**
 * Owners' and admins' *Needs attention*: Land & title's blocked parcels and Projects' late
 * milestones in one queue, from whichever of the two the organization has and they can view.
 */
export function showsAttention(access: HomeAccess): boolean {
  return executive(access) && (canViewModule(access, 'land') || canViewModule(access, 'projects'))
}

const hasLive = (access: HomeAccess, module: PermissionModule) =>
  homeKpis(access, access.roleKey).some((k) => k.live && k.module === module)

/** Whether Home needs the Land & title chunk and its reads: a live tile, or the section. */
export function needsLandHome(access: HomeAccess): boolean {
  return showsLandSection(access) || hasLive(access, 'land')
}

/**
 * "Application from … to review" (slice 4 plan §7): for whoever can act on one, the review's
 * Accept (Sales create and Compliance edit) or Decline (Sales edit), as the server decides.
 * "A-14 ready for allocation" (slice 6): Sales edit, with Sales alone.
 */
export function showsSalesQueue(access: HomeAccess): boolean {
  const p = access.permissions
  if (!canViewModule(access, 'sales')) return false
  if (can(p, 'sales', 'edit')) return true
  return (
    access.features.has('sales.applications') &&
    can(p, 'sales', 'create') &&
    can(p, 'compliance', 'edit')
  )
}

/**
 * Sales' part of Home: the sales role's queue and *Availability* panel (slice 1 plan §7), and
 * owners' and admins' queue of applications to review when they can act on them.
 */
export function showsSalesSection(access: HomeAccess): boolean {
  if (access.roleKey === 'sales') return canViewModule(access, 'sales')
  return executive(access) && showsSalesQueue(access)
}

/** Whether Home needs the Sales chunk and its reads: the *Units available* tile, or the panel. */
export function needsSalesHome(access: HomeAccess): boolean {
  return showsSalesSection(access) || hasLive(access, 'sales')
}

/**
 * Finance's part of Home (Sales slice 7, question 12): the Finance role's queue of refunds to pay,
 * for whoever records them (Finance create), as the server decides.
 */
export function showsFinanceSection(access: HomeAccess): boolean {
  return (
    access.roleKey === 'finance' &&
    canViewModule(access, 'finance') &&
    can(access.permissions, 'finance', 'create')
  )
}

/** Whether Home needs the Finance chunk and its read: a live tile, or the queue. */
export function needsFinanceHome(access: HomeAccess): boolean {
  return showsFinanceSection(access) || hasLive(access, 'finance')
}

/** Whether Home needs the Projects chunk and its reads: a live tile, or the PM's section. */
export function needsProjectsHome(access: HomeAccess): boolean {
  return showsProjectsSection(access) || hasLive(access, 'projects')
}

/** Homes with project parts get the top bar's project filter (plan question 8). */
export function homeHasProjectParts(access: HomeAccess): boolean {
  return needsProjectsHome(access) || (showsAttention(access) && canViewModule(access, 'projects'))
}
