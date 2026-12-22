import { z } from 'zod'
import { auditActor, auditFieldChange } from '../audit/schema'
import { nigerianState } from '../common/nigeria'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { PARCEL_STATUSES } from '../land/catalog'
import { ENCUMBRANCE_TYPES } from '../land/encumbrance'
import { optionalText } from '../land/fields'
import { canonicalLga, checkLga } from '../land/schema'
import {
  MAX_EVIDENCE_FILES,
  MAX_PROJECT_AREAS,
  MAX_PROJECT_PARCELS,
  MILESTONE_STATUSES,
  PERCENT_STEP,
  PROJECT_PHASES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  SITE_WIDE_AREA,
} from './catalog'
import { COSTS_FROM } from './costs-catalog'
import { DIARY_DELAY_REASONS, ISSUE_TYPES } from './diary-catalog'
import { lagosTodayIso } from './progress'

export const projectType = z.enum(PROJECT_TYPES)
export const projectStatus = z.enum(PROJECT_STATUSES)
export const projectPhase = z.enum(PROJECT_PHASES)
export const milestoneStatusEnum = z.enum(MILESTONE_STATUSES)

const noHidden = (v: string) => !hasHiddenCharacters(v)

export const projectName = z
  .string()
  .trim()
  .min(2, { message: 'Enter a project name of at least 2 characters' })
  .max(120, { message: 'Use 120 characters or fewer' })
  .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

export const areaName = z
  .string()
  .trim()
  .min(1, { message: 'Enter an area name' })
  .max(40, { message: 'Use 40 characters or fewer' })
  .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
  .refine((v) => v.toLowerCase() !== SITE_WIDE_AREA.toLowerCase(), {
    message: 'Site-wide is always there. Name the area, e.g. Block A',
  })

const milestoneName = z
  .string()
  .trim()
  .min(2, { message: 'Enter a milestone name of at least 2 characters' })
  .max(120, { message: 'Use 120 characters or fewer' })
  .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

/** 0–100 in steps of 5 (spec question 3). */
export const phasePercent = z
  .number()
  .int()
  .min(0)
  .max(100)
  .refine((v) => v % PERCENT_STEP === 0, { message: 'Use steps of 5%' })

/** On or before today in Lagos; the server checks again with its own clock. */
const pastDate = isoDate.refine((v) => v <= lagosTodayIso(), {
  message: 'Enter a date on or before today.',
})

const distinct = <T>(list: readonly T[], key: (v: T) => unknown = (v) => v) =>
  new Set(list.map(key)).size === list.length

const plannedPhaseInput = z.strictObject({
  phase: projectPhase,
  plannedStartOn: isoDate.nullish(),
  plannedEndOn: isoDate.nullish(),
})

const phaseList = z
  .array(plannedPhaseInput)
  .min(1, { message: 'Keep at least one phase' })
  .max(PROJECT_PHASES.length)
  .refine((v) => distinct(v, (p) => p.phase), { message: 'Pick each phase once' })

const areaNames = z
  .array(areaName)
  .max(MAX_PROJECT_AREAS, { message: `Add up to ${MAX_PROJECT_AREAS} areas` })
  .refine((v) => distinct(v, (n) => n.toLowerCase()), { message: 'Name each area once' })

const plannedUnits = z
  .number()
  .int()
  .min(1, { message: 'Enter at least 1 unit' })
  .max(100_000, { message: 'Enter 100,000 units or fewer' })

type Dated = { plannedStartOn?: string | null; plannedHandoverOn?: string | null }

/** Both dates or neither, start on or before handover. */
function checkProjectDates(v: Dated, ctx: z.RefinementCtx): void {
  const start = v.plannedStartOn ?? null
  const end = v.plannedHandoverOn ?? null
  if ((start === null) !== (end === null)) {
    const path = start === null ? 'plannedStartOn' : 'plannedHandoverOn'
    ctx.addIssue({ code: 'custom', path: [path], message: 'Enter both dates, or neither for now' })
  } else if (start && end && start > end) {
    ctx.addIssue({
      code: 'custom',
      path: ['plannedHandoverOn'],
      message: 'Enter a handover date on or after the start',
    })
  }
}

type PhaseDates = { plannedStartOn?: string | null; plannedEndOn?: string | null }

/** A phase's planned dates: both or neither, in order, inside the project's dates. */
export function phaseDatesProblem(phase: PhaseDates, project: Dated): string | null {
  const start = phase.plannedStartOn ?? null
  const end = phase.plannedEndOn ?? null
  if ((start === null) !== (end === null)) return 'Enter both phase dates, or neither'
  if (!start || !end) return null
  if (start > end) return 'Enter an end date on or after the start'
  const from = project.plannedStartOn ?? null
  const to = project.plannedHandoverOn ?? null
  if (!from || !to) return "Set the project's planned dates first"
  if (start < from || end > to) return 'Keep phase dates between the planned start and handover'
  return null
}

export const createProjectInput = z
  .strictObject({
    name: projectName,
    entityId: id,
    type: projectType,
    state: nigerianState,
    lga: z.string().trim().min(1, { message: 'Choose an LGA' }).max(80),
    area: optionalText(120, 'the area'),
    plannedStartOn: isoDate.nullish(),
    plannedHandoverOn: isoDate.nullish(),
    plannedUnits: plannedUnits.nullish(),
    areas: areaNames.default([]),
    /** Default: the creator, when they may manage it. */
    managerMemberId: id.nullish(),
    parcelIds: z
      .array(id)
      .max(MAX_PROJECT_PARCELS, { message: `Link up to ${MAX_PROJECT_PARCELS} parcels` })
      .refine((v) => distinct(v), { message: 'Link each parcel once' })
      .default([]),
    /** Absent: all eight, with suggested dates when the project has dates. */
    phases: phaseList.optional(),
  })
  .superRefine((v, ctx) => {
    checkLga(v, ctx)
    checkProjectDates(v, ctx)
    v.phases?.forEach((p, i) => {
      const problem = phaseDatesProblem(p, v)
      if (problem) ctx.addIssue({ code: 'custom', path: ['phases', i], message: problem })
    })
  })
  .transform(canonicalLga)
export type CreateProjectInput = z.input<typeof createProjectInput>

/**
 * Only the fields sent change. An area left out of `areas` is archived; one with an id is kept
 * (renamed when its name differs); one without is added.
 */
export const updateProjectInput = z
  .strictObject({
    id,
    expectedVersion: z.number().int().min(1),
    name: projectName.optional(),
    entityId: id.optional(),
    type: projectType.optional(),
    state: nigerianState.optional(),
    lga: z.string().trim().min(1, { message: 'Choose an LGA' }).max(80).optional(),
    area: optionalText(120, 'the area').optional(),
    plannedStartOn: isoDate.nullish(),
    plannedHandoverOn: isoDate.nullish(),
    plannedUnits: plannedUnits.nullish(),
    managerMemberId: id.nullish(),
    areas: z
      .array(z.strictObject({ id: id.optional(), name: areaName }))
      .max(MAX_PROJECT_AREAS, { message: `Add up to ${MAX_PROJECT_AREAS} areas` })
      .refine((v) => distinct(v, (a) => a.name.toLowerCase()), { message: 'Name each area once' })
      .refine((v) => distinct(v.filter((a) => a.id)), { message: 'Name each area once' })
      .optional(),
  })
  .superRefine((v, ctx) => {
    checkLga(v, ctx)
    if (v.plannedStartOn !== undefined && v.plannedHandoverOn !== undefined) {
      checkProjectDates(v, ctx)
    }
  })
  .transform(canonicalLga)
export type UpdateProjectInput = z.input<typeof updateProjectInput>

export const setProjectStatusInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  status: projectStatus,
})

export const PROJECT_FILTERS = [
  'all',
  'in_construction',
  'behind',
  'planning',
  'completed',
  'archived',
] as const
export const PROJECT_SORTS = ['updated', 'name', 'handover', 'progress'] as const

export const listProjectsInput = paginationInput.extend({
  q: z.string().trim().max(80).optional(),
  /** `all` = not archived; `completed` = completed and handed over. */
  filter: z.enum(PROJECT_FILTERS).default('all'),
  /** The company switcher (decision 0014), intersected with the viewer's companies. */
  entityId: id.optional(),
  sort: z.enum(PROJECT_SORTS).default('updated'),
  dir: z.enum(['asc', 'desc']).default('desc'),
})
export type ListProjectsInput = z.input<typeof listProjectsInput>

export const projectOptionsInput = paginationInput.extend({
  q: z.string().trim().max(80).optional(),
  entityId: id.optional(),
})

export const projectNameTakenInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  excludeId: id.optional(),
})

export const managerOptionsInput = paginationInput.extend({
  entityId: id,
  /**
   * The project being edited: members limited to projects are offered only for their own
   * (decision 0030). Without it, the choices are for a new project.
   */
  projectId: id.optional(),
  q: z.string().trim().max(80).optional(),
})

export const projectActivityInput = paginationInput.extend({ id })

export const parcelCandidatesInput = z.strictObject({
  projectId: id.optional(),
  q: z.string().trim().max(100).optional(),
  page: paginationInput.shape.page,
  pageSize: z.coerce.number().int().min(1).max(20).default(20),
})

export const parcelLinkInput = z.strictObject({ projectId: id, parcelId: id })

export const setPhasesInput = z.strictObject({
  projectId: id,
  expectedPlanVersion: z.number().int().min(1),
  phases: phaseList,
})

export const createMilestoneInput = z.strictObject({
  projectId: id,
  expectedPlanVersion: z.number().int().min(1),
  phaseId: id,
  name: milestoneName,
  plannedOn: isoDate,
  /** Defaults to the planned date. */
  forecastOn: isoDate.optional(),
})

export const updateMilestoneInput = z.strictObject({
  id,
  expectedPlanVersion: z.number().int().min(1),
  name: milestoneName.optional(),
  phaseId: id.optional(),
  plannedOn: isoDate.optional(),
  forecastOn: isoDate.optional(),
})

export const removeMilestoneInput = z.strictObject({
  id,
  expectedPlanVersion: z.number().int().min(1),
})

const evidenceFileIds = z
  .array(id)
  .max(MAX_EVIDENCE_FILES, { message: `Add up to ${MAX_EVIDENCE_FILES} files` })
  .refine((v) => distinct(v), { message: 'Add each file once' })
  .default([])

export const markMilestoneDoneInput = z.strictObject({
  id,
  expectedPlanVersion: z.number().int().min(1),
  doneOn: pastDate,
  evidenceFileIds,
})

export const reopenMilestoneInput = z.strictObject({
  id,
  expectedPlanVersion: z.number().int().min(1),
  /** *What happened*. */
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say what happened, e.g. slab failed inspection' })
    .max(300, { message: 'Use 300 characters or fewer' })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})

const phaseProgressInput = z
  .strictObject({
    phaseId: id,
    percent: phasePercent,
    /** Absent: follows the % (first move above 0 sets today). */
    actualStartOn: pastDate.nullish(),
    /** Absent: today on reaching 100. */
    actualEndOn: pastDate.nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.actualEndOn && v.percent < 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['actualEndOn'],
        message: 'A phase ends only at 100%',
      })
    }
    if (v.actualStartOn && v.actualEndOn && v.actualStartOn > v.actualEndOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['actualEndOn'],
        message: 'Enter an end date on or after the start',
      })
    }
  })

const milestoneDoneInput = z.strictObject({ id, doneOn: pastDate, evidenceFileIds })

export const updateProgressInput = z
  .strictObject({
    projectId: id,
    expectedPlanVersion: z.number().int().min(1),
    phases: z.array(phaseProgressInput).max(PROJECT_PHASES.length).default([]),
    milestones: z.array(milestoneDoneInput).max(50).default([]),
  })
  .refine((v) => distinct(v.phases, (p) => p.phaseId), {
    path: ['phases'],
    message: 'Send each phase once',
  })
  .refine((v) => distinct(v.milestones, (m) => m.id), {
    path: ['milestones'],
    message: 'Send each milestone once',
  })
export type UpdateProgressInput = z.input<typeof updateProgressInput>

/** `saveId` is the one a save returned (a random UUID, not a row id). */
export const undoProgressInput = z.strictObject({ projectId: id, saveId: z.uuid() })

export const evidenceLinkInput = z.strictObject({
  milestoneId: id,
  fileId: id,
  disposition: z.enum(['inline', 'attachment']),
})
export const evidenceLinkOutput = z.object({ url: z.url(), expiresAt: z.iso.datetime() })

// ---------------------------------------------------------------------------------------------
// Outputs

const percentText = z.string().regex(/^\d{1,3}\.\d{2}$/)
/** A stored amount, "3100000000.00". */
const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)

export const nextMilestone = z.object({
  id,
  name: z.string(),
  plannedOn: isoDate,
  forecastOn: isoDate,
  status: milestoneStatusEnum,
})

export const projectRow = z.object({
  id,
  name: z.string(),
  type: projectType,
  status: projectStatus,
  entity: z.object({ id, name: z.string() }),
  location: z.object({ state: nigerianState, lga: z.string(), area: z.string().nullable() }),
  /** The first present phase under 100%; null when all are done. */
  currentPhase: projectPhase.nullable(),
  /** "46.00", stored on every phase change. */
  progressPercent: percentText,
  /** "52.00", worked out for today. */
  plannedPercent: percentText,
  schedule: z.object({ behind: z.boolean(), daysBehind: z.number().int().nullable() }),
  /** The undone milestone with the earliest forecast. */
  nextMilestone: nextMilestone.nullable(),
  manager: z.object({ name: z.string() }).nullable(),
  plannedHandoverOn: isoDate.nullable(),
  archivedAt: z.iso.datetime().nullable(),
  /** Σ phase budgets ("0.00" without a BoQ); null when BoQ and budget isn't available. */
  budget: moneyText.nullable(),
})
export type ProjectRow = z.infer<typeof projectRow>

export const listProjectsOutput = paginated(projectRow).extend({
  /** The subtitle's numbers, within the viewer's companies ∩ `entityId`. */
  counts: z.object({
    /** Counts against the plan: not archived, not handed over. */
    active: z.number().int().min(0),
    /** Not archived, in construction. */
    inConstruction: z.number().int().min(0),
    planning: z.number().int().min(0),
    behind: z.number().int().min(0),
  }),
})
export type ListProjectsOutput = z.infer<typeof listProjectsOutput>

export const projectOption = z.object({ id, name: z.string(), entityId: id, status: projectStatus })

export const managerOption = z.object({ memberId: id, name: z.string(), roleName: z.string() })

export const projectPhaseRow = z.object({
  id,
  phase: projectPhase,
  plannedStartOn: isoDate.nullable(),
  plannedEndOn: isoDate.nullable(),
  actualStartOn: isoDate.nullable(),
  actualEndOn: isoDate.nullable(),
  percentComplete: z.number().int().min(0).max(100),
  plannedPercentToday: percentText,
  /** Its BoQ items' total; null when BoQ and budget isn't available. */
  budget: moneyText.nullable(),
})
export type ProjectPhaseRow = z.infer<typeof projectPhaseRow>

export const milestoneRow = z.object({
  id,
  phaseId: id,
  name: z.string(),
  plannedOn: isoDate,
  forecastOn: isoDate,
  doneOn: isoDate.nullable(),
  doneBy: z.object({ name: z.string() }).nullable(),
  status: milestoneStatusEnum,
  daysLate: z.number().int().nullable(),
  /** The forecast falls after the planned handover (amber note; not refused). */
  afterHandover: z.boolean(),
  evidence: z.array(z.object({ fileId: id, name: z.string(), kind: z.string() })),
})
export type MilestoneRow = z.infer<typeof milestoneRow>

export const encumbranceKind = z.enum(ENCUMBRANCE_TYPES)

/**
 * Land's rule on every read (decision 0027), never a copy. A null name: the parcel is in a
 * company the viewer can't see. The holder (mortgagee, claimant) is never named here.
 */
export const projectBanner = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('blocked'),
    parcelId: id.nullable(),
    parcelName: z.string().nullable(),
    encumbranceType: encumbranceKind,
    reference: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('encumbered'),
    parcelId: id,
    parcelName: z.string(),
    encumbranceType: encumbranceKind,
  }),
])
export type ProjectBanner = z.infer<typeof projectBanner>

export const projectParcel = z.object({
  parcelId: id,
  reference: z.string(),
  name: z.string(),
  status: z.enum(PARCEL_STATUSES),
  entityName: z.string(),
  /** Held by another company than the project's. */
  otherCompany: z.boolean(),
  /** Prospect or under acquisition. */
  notAcquired: z.boolean(),
  archived: z.boolean(),
})

export const projectDetail = projectRow.extend({
  version: z.number().int().min(1),
  planVersion: z.number().int().min(1),
  plannedStartOn: isoDate.nullable(),
  plannedUnits: z.number().int().nullable(),
  /**
   * Sales' units ("Units 60 · 0 sold"): null unless Sales is available, the viewer can see
   * Sales and the project has units. Then the header shows it instead of planned units.
   */
  units: z.object({ total: z.number().int().min(0), sold: z.number().int().min(0) }).nullable(),
  areas: z.array(z.object({ id, name: z.string() })),
  manager: z.object({ memberId: id, name: z.string() }).nullable(),
  /** Catalog order. */
  phases: z.array(projectPhaseRow),
  /** Phase order, then planned date. */
  milestones: z.array(milestoneRow),
  /** null when Land & title isn't available to the organization. */
  parcels: z
    .object({
      items: z.array(projectParcel),
      /** Linked parcels the viewer can't see ("1 parcel in a company you can't see"). */
      hiddenCount: z.number().int().min(0),
    })
    .nullable(),
  /** Blocked first. */
  banners: z.array(projectBanner),
  can: z.object({
    edit: z.boolean(),
    delete: z.boolean(),
    linkParcels: z.boolean(),
    changeStatus: z.boolean(),
  }),
  nextStatuses: z.array(
    z.object({ status: projectStatus, label: z.string(), needsConfirm: z.boolean() }),
  ),
  readOnly: z.enum(['archived', 'entity_archived']).nullable(),
  /** Slice 3's budget facts; null when BoQ and budget isn't available. */
  costs: z
    .object({
      budget: moneyText,
      /** Σ original budgets; null until kept ("Revised from …" when it differs). */
      originalTotal: moneyText.nullable(),
      baselinedAt: z.iso.datetime().nullable(),
      /** Phases weigh their budgets once the BoQ total is above 0 (decision 0034). */
      weightedBy: z.enum(['budget', 'default']),
      /** Present phases without BoQ items, which weigh nothing ("Handover has no BoQ items…"). */
      unweightedPhases: z.array(projectPhase),
      /** Slice 4: approved POs not yet received ('0.00' without purchasing). */
      committed: moneyText,
      /** Slice 4: goods received at PO rates ('0.00' without purchasing). */
      actual: moneyText,
    })
    .nullable(),
})
export type ProjectDetail = z.infer<typeof projectDetail>

export const progressSave = z.object({
  project: projectDetail,
  /** null when the save changed nothing. */
  undo: z.object({ saveId: z.uuid(), until: z.iso.datetime() }).nullable(),
})
export type ProgressSave = z.infer<typeof progressSave>

export const parcelCandidate = z.object({
  parcelId: id,
  reference: z.string(),
  name: z.string(),
  status: z.enum(PARCEL_STATUSES),
  entityId: id,
  entityName: z.string(),
  otherCompany: z.boolean(),
  notAcquired: z.boolean(),
  blocked: z.boolean(),
  /** Any active encumbrance, blocking or not. */
  encumbered: z.boolean(),
  /** Projects in the viewer's scope it's already on. */
  linkedTo: z.array(z.object({ id, name: z.string() })),
})
export type ParcelCandidate = z.infer<typeof parcelCandidate>

export const projectTimelineEvent = z.object({
  id,
  at: z.iso.datetime(),
  actor: auditActor,
  action: z.string(),
  what: z.string(),
  changes: z.array(auditFieldChange),
})

// Home (plan §7) ----------------------------------------------------------------------------

export const projectsHomeInput = z.strictObject({
  view: z.enum(['pm', 'executive']),
  entityId: id.optional(),
  /** The project filter: outside scope gives empty parts, never an error. */
  projectId: id.optional(),
})

const queueBase = {
  projectId: id,
  projectName: z.string(),
  /** Late: the planned date; due: the forecast; blocked: the oldest blocking date. */
  due: isoDate,
  /** rose: late over 7 days or a sales block; amber: late; slate: due soon. */
  tone: z.enum(['rose', 'amber', 'slate']),
}

export const projectQueueItem = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('milestone_late'),
    ...queueBase,
    milestoneId: id,
    milestoneName: z.string(),
    days: z.number().int(),
  }),
  /** The executive's *Needs attention*: late by more than 7 days. */
  z.object({
    kind: z.literal('milestone_late_major'),
    ...queueBase,
    milestoneId: id,
    milestoneName: z.string(),
    days: z.number().int(),
  }),
  z.object({
    kind: z.literal('milestone_due'),
    ...queueBase,
    milestoneId: id,
    milestoneName: z.string(),
    /** Days until the forecast (0 = today). */
    days: z.number().int(),
  }),
  z.object({
    kind: z.literal('parcel_blocked'),
    ...queueBase,
    /** The oldest blocking date; null when the parcel is hidden from the viewer (it's Land's fact). */
    due: isoDate.nullable(),
    /** null: in a company the viewer can't see, or without Land & title view (Open project). */
    parcelId: id.nullable(),
    parcelName: z.string().nullable(),
    encumbranceType: encumbranceKind,
  }),
])
export type ProjectQueueItem = z.infer<typeof projectQueueItem>

/**
 * Slice 2's PM queue items (plan §8). Their own list beside `queue`, so slice 1's renderers stay
 * exhaustive; the web merges both with `byDueThenImpact`.
 */
export const siteQueueItem = z.discriminatedUnion('kind', [
  /** Slice 2: an open project in construction with no entry yesterday (never for a Sunday). */
  z.object({
    kind: z.literal('diary_missing'),
    ...queueBase,
    /** Yesterday. */
    due: isoDate,
  }),
  /** Slice 2: rose for safety, amber otherwise; due on the day it was raised. */
  z.object({
    kind: z.literal('issue_open'),
    ...queueBase,
    issueId: id,
    issueType: z.enum(ISSUE_TYPES),
    /** The first 80 characters: "Safety issue open 3 days · scaffold, Block B". */
    description: z.string(),
    areaName: z.string().nullable(),
    days: z.number().int().min(0),
  }),
])
export type SiteQueueItem = z.infer<typeof siteQueueItem>

const procurementBase = {
  /** request_waiting: needed by; delivery_due: deliver by; po_rejected: the decision day. */
  due: isoDate,
  tone: z.enum(['rose', 'amber', 'slate']),
}

/**
 * Slice 4's PM queue items (plan §8): their own list, as `siteQueueItem`, merged by the web with
 * `byDueThenImpact`. Each leaves once its record changes.
 */
export const procurementQueueItem = z.discriminatedUnion('kind', [
  /** A request not yet on a PO: rose once past its needed-by, amber within 2 days. */
  z.object({
    kind: z.literal('request_waiting'),
    ...procurementBase,
    projectId: id,
    projectName: z.string(),
    requestId: id,
    reference: z.string(),
    /** "2,000 bag · Cement 42.5R" (+ more lines). */
    summary: z.string(),
    lineCount: z.number().int().min(1),
  }),
  /** An approved PO due today or overdue and still open; rose once past. */
  z.object({
    kind: z.literal('delivery_due'),
    ...procurementBase,
    projectId: id,
    projectName: z.string(),
    poId: id,
    reference: z.string(),
    vendorName: z.string(),
    summary: z.string(),
  }),
  /** A draft whose last request was rejected (or expired); leaves once it's edited or sent. */
  z.object({
    kind: z.literal('po_rejected'),
    ...procurementBase,
    projectId: id,
    projectName: z.string(),
    poId: id,
    reference: z.string(),
    outcome: z.enum(['rejected', 'expired']),
    byName: z.string().nullable(),
  }),
  /** A vendor with a recent or open PO in view whose registration expires within 30 days. */
  z.object({
    kind: z.literal('registration_expiring'),
    ...procurementBase,
    vendorId: id,
    vendorName: z.string(),
    body: z.string(),
    expiresOn: isoDate,
    /** Days left (negative once expired). */
    days: z.number().int(),
  }),
])
export type ProcurementQueueItem = z.infer<typeof procurementQueueItem>

const TONE_ORDER = { rose: 0, amber: 1, slate: 2 } as const

/**
 * Queue order (plan §8): by due date, then impact (rose → amber → slate). An item with no date
 * (a block on a hidden parcel) goes first, as a sales block already in force.
 */
export function byDueThenImpact(
  a: { due: string | null; tone: keyof typeof TONE_ORDER },
  b: { due: string | null; tone: keyof typeof TONE_ORDER },
): number {
  const byDue =
    a.due === b.due ? 0 : a.due === null ? -1 : b.due === null ? 1 : a.due.localeCompare(b.due)
  return byDue || TONE_ORDER[a.tone] - TONE_ORDER[b.tone]
}

export const projectsHome = z.object({
  /** Any non-archived project in view; without one the tile offers New project. */
  hasProjects: z.boolean(),
  pm: z
    .object({
      progress: z.object({
        /** Open projects in view. */
        count: z.number().int().min(0),
        behind: z.number().int().min(0),
        /** The only one, or the furthest behind. */
        focus: z
          .object({
            id,
            name: z.string(),
            progressPercent: percentText,
            plannedPercent: percentText,
            behind: z.boolean(),
            daysBehind: z.number().int().nullable(),
          })
          .nullable(),
      }),
      queue: z.object({ items: z.array(projectQueueItem), total: z.number().int().min(0) }),
      /** Slice 2's diary and issue items; null when the site diary isn't available. */
      siteQueue: z
        .object({ items: z.array(siteQueueItem), total: z.number().int().min(0) })
        .nullable(),
      /** Slice 2's *On site today* tile; null when the site diary isn't available. */
      onSite: z
        .object({
          /** Per project, each area's latest count today (workersToday), summed. */
          workersToday: z.number().int().min(0),
          perProject: z.array(
            z.object({ projectId: id, name: z.string(), workers: z.number().int().min(0) }),
          ),
          yesterdayWorkers: z.number().int().min(0),
          /** Entries with a delay since Monday (Lagos). */
          delaysThisWeek: z.number().int().min(0),
          entriesToday: z.number().int().min(0),
        })
        .nullable(),
      /** Slice 2's *Open issues* tile; null when the site diary isn't available. */
      issues: z
        .object({
          open: z.number().int().min(0),
          byType: z.object({
            safety: z.number().int().min(0),
            quality: z.number().int().min(0),
            other: z.number().int().min(0),
          }),
        })
        .nullable(),
      /** Slice 2's *Today on site* panel, newest first, at most 8; null without the feature. */
      todayOnSite: z
        .array(
          z.object({
            entryId: id,
            project: z.object({ id, name: z.string() }),
            area: z.object({ id, name: z.string() }).nullable(),
            authorName: z.string(),
            /** When it was written on the phone: the time the panel shows, as the feed does. */
            savedOnDeviceAt: z.iso.datetime(),
            receivedAt: z.iso.datetime(),
            workers: z.number().int().min(0),
            delay: z
              .object({ reason: z.enum(DIARY_DELAY_REASONS), minutesLost: z.number().int() })
              .nullable(),
          }),
        )
        .nullable(),
      /** Slice 4: POs and requests; null when purchasing isn't available. */
      procurement: z
        .object({
          /** The *POs in approval* tile: drafts waiting in view. */
          inApproval: z.object({
            count: z.number().int().min(0),
            total: moneyText,
            /** The only one, or the oldest. */
            focus: z.object({ poId: id, reference: z.string(), waitingOn: z.string() }).nullable(),
          }),
          queue: z.object({
            items: z.array(procurementQueueItem),
            total: z.number().int().min(0),
          }),
          /** Approved POs due today or overdue, for *Today on site*; at most 8. */
          deliveriesToday: z.array(
            z.object({
              poId: id,
              reference: z.string(),
              project: z.object({ id, name: z.string() }),
              vendorName: z.string(),
              summary: z.string(),
              deliverBy: isoDate,
            }),
          ),
        })
        .nullable(),
      /** Not done, forecast within 30 days, late first; at most 8. */
      upcoming: z.array(
        z.object({
          milestoneId: id,
          name: z.string(),
          projectId: id,
          projectName: z.string(),
          forecastOn: isoDate,
          status: milestoneStatusEnum,
        }),
      ),
    })
    .nullable(),
  executive: z
    .object({
      /**
       * Progress over open and completed projects, weighted by budget (a project without a BoQ
       * weighs the average budget of those with one); the plain mean with no BoQ anywhere. null
       * without any project.
       */
      completion: z.object({
        percent: percentText.nullable(),
        active: z.number().int().min(0),
        behind: z.number().int().min(0),
        weightedBy: z.enum(['budget', 'default']),
      }),
      /** Late over 7 days on open projects; with a project chosen, its blocked parcels too. */
      attention: z.object({ items: z.array(projectQueueItem), total: z.number().int().min(0) }),
      /**
       * Slice 3's *Budget variance* panel: projects with a BoQ, the largest overrun first, then
       * the largest budget; at most 6. null when BoQ and budget isn't available.
       */
      budget: z
        .object({
          items: z.array(
            z.object({
              projectId: id,
              name: z.string(),
              budget: moneyText,
              /** null until the original budget is kept. */
              originalTotal: moneyText.nullable(),
              spent: moneyText,
              overBy: moneyText.nullable(),
            }),
          ),
          /** Projects in view with a BoQ ("View all"). */
          total: z.number().int().min(0),
          costsFrom: z.enum(COSTS_FROM),
        })
        .nullable(),
    })
    .nullable(),
})
export type ProjectsHome = z.infer<typeof projectsHome>
