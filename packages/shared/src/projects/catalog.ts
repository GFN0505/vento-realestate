// Projects & site, slice 1 (plan §2): the fixed lists, their words and the product settings the
// forms, the server and the tests share. No zod here, so the web's light chunks can import it.

export const PROJECT_TYPES = [
  'residential_estate',
  'apartments',
  'mixed_use',
  'commercial',
] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  residential_estate: 'Residential estate',
  apartments: 'Apartments',
  mixed_use: 'Mixed use',
  commercial: 'Commercial',
}

/** In the order a project moves through them; `approved` is only a label (spec). */
export const PROJECT_STATUSES = [
  'planning',
  'approved',
  'in_construction',
  'completed',
  'handed_over',
] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: 'Planning',
  approved: 'Approved',
  in_construction: 'In construction',
  completed: 'Completed',
  handed_over: 'Handed over',
}

/** The catalog, in the order phases are shown and dates are suggested (spec question 2). */
export const PROJECT_PHASES = [
  'site_prep',
  'substructure',
  'superstructure',
  'roofing',
  'mep',
  'finishing',
  'external_works',
  'handover',
] as const
export type ProjectPhase = (typeof PROJECT_PHASES)[number]

export const PHASE_LABELS: Record<ProjectPhase, string> = {
  site_prep: 'Site preparation',
  substructure: 'Substructure',
  superstructure: 'Superstructure',
  roofing: 'Roofing',
  mep: 'MEP',
  finishing: 'Finishing',
  external_works: 'External works',
  handover: 'Handover',
}

/**
 * Default weights (spec): a product setting, not a statutory number, so a constant. They sum to
 * 100 and are normalised over the phases a project keeps. Slice 3 weights by phase budgets.
 */
export const DEFAULT_PHASE_WEIGHTS: Record<ProjectPhase, number> = {
  site_prep: 5,
  substructure: 15,
  superstructure: 30,
  roofing: 10,
  mep: 15,
  finishing: 15,
  external_works: 7,
  handover: 3,
}

/** Worked out from dates, never stored (plan §2). */
export const MILESTONE_STATUSES = ['scheduled', 'due_soon', 'late', 'done'] as const
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number]

export const MILESTONE_STATUS_LABELS: Record<MilestoneStatus, string> = {
  scheduled: 'Scheduled',
  due_soon: 'Due soon',
  late: 'Late',
  done: 'Done',
}

/** Planned % ahead of done % by this many points (or any late milestone) is *behind schedule*. */
export const BEHIND_POINTS = 10
/** A milestone due within this many days is `due_soon`. */
export const DUE_SOON_DAYS = 7
/** Late by more than this reaches the MD's *Needs attention* (and turns rose in the PM queue). */
export const MAJOR_LATE_DAYS = 7
/** **Undo** in the progress toast: the author, within this many seconds. */
export const PROGRESS_UNDO_SECONDS = 120
/** Phase % moves in 5% steps (spec question 3). */
export const PERCENT_STEP = 5

export const MAX_PROJECT_PARCELS = 20
export const MAX_PROJECT_AREAS = 50
export const MAX_PROJECT_MILESTONES = 200
export const MAX_EVIDENCE_FILES = 10

/** The implicit area every project has (slice 2's diary uses null for it); reserved as a name. */
export const SITE_WIDE_AREA = 'Site-wide'

/** Open: Land's archive rule, the PM queue and the late-milestone items use these. */
export const OPEN_PROJECT_STATUSES = [
  'planning',
  'approved',
  'in_construction',
] as const satisfies readonly ProjectStatus[]

/** An open project: not archived, and planning, approved or in construction. */
export function isOpenProject(p: { status: ProjectStatus; archivedAt: unknown }): boolean {
  return !p.archivedAt && (OPEN_PROJECT_STATUSES as readonly ProjectStatus[]).includes(p.status)
}

/** Counts against the plan's `projects` limit: not archived and not handed over (spec question 15). */
export function countsAgainstPlan(p: { status: ProjectStatus; archivedAt: unknown }): boolean {
  return !p.archivedAt && p.status !== 'handed_over'
}
