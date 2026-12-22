import { PROJECT_PHASES, PROJECT_STATUSES, PROJECT_TYPES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { members } from './access'
import { users } from './auth'
import { budgetBaselines } from './costs'
import { files } from './files'
import { parcels } from './land'
import { entities, organizations } from './organization'

// Projects & site, slice 1 (plan §3). Organization-scoped with composite same-organization keys
// (decision 0012). A project belongs to one company; its children have no entity_id and reach
// scope through the project (projectScope). Catalog order lives in @vento/shared.

export const projectType = pgEnum('project_type', PROJECT_TYPES)
export const projectStatus = pgEnum('project_status', PROJECT_STATUSES)
export const projectPhase = pgEnum('project_phase', PROJECT_PHASES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

/**
 * budget_baselines (organization_id, project_id, id). Typed, so the two tables' keys to each
 * other don't make TypeScript infer each table from the other.
 */
const baselineKey = (): [AnyPgColumn, AnyPgColumn, AnyPgColumn] => [
  budgetBaselines.organizationId,
  budgetBaselines.projectId,
  budgetBaselines.id,
]

export const projects = pgTable(
  'projects',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    name: text().notNull(),
    type: projectType().notNull(),
    status: projectStatus().notNull().default('planning'),
    /** Validated against NIGERIAN_STATES and the LGA list by zod, as parcels. */
    state: text().notNull(),
    lga: text().notNull(),
    area: text(),
    /** Optional only while planning (onboarding creates one without them). */
    plannedStartOn: date({ mode: 'string' }),
    plannedHandoverOn: date({ mode: 'string' }),
    /** Until Sales creates units. */
    plannedUnits: integer(),
    managerMemberId: uuid(),
    /** Derived from the phases and stored in every transaction that changes them; never typed. */
    progressPercent: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    /** Details (edit, status, archive). */
    version: integer().notNull().default(1),
    /** Phases, milestones and progress. */
    planVersion: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    archivedAt: timestamptz(),
    archivedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** When the phases' original budgets were kept (slice 3): once, never overwritten. */
    budgetBaselinedAt: timestamptz(),
    budgetBaselinedByUserId: uuid().references((): AnyPgColumn => users.id, {
      onDelete: 'restrict',
    }),
    /** The current version of the original budget (decision 0038); moves only forward. */
    budgetBaselineId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('projects_org_id_unique').on(t.organizationId, t.id),
    // Slice 4's purchase orders point at (organization_id, project_id, entity_id): a PO is always
    // in its project's company, and the company can't change once one exists.
    unique('projects_org_id_entity_unique').on(t.organizationId, t.id, t.entityId),
    foreignKey({
      name: 'projects_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'projects_manager_fk',
      columns: [t.organizationId, t.managerMemberId],
      foreignColumns: [members.organizationId, members.id],
    }),
    // One of this project's own versions.
    foreignKey({
      name: 'projects_budget_baseline_fk',
      columns: [t.organizationId, t.id, t.budgetBaselineId],
      foreignColumns: baselineKey(),
    }),
    uniqueIndex('projects_org_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index('projects_org_entity_idx').on(t.organizationId, t.entityId),
    index('projects_org_status_idx')
      .on(t.organizationId, t.status)
      .where(sql`${t.archivedAt} is null`),
    index('projects_org_updated_idx').on(t.organizationId, t.updatedAt),
    index('projects_manager_idx').on(t.managerMemberId),
    index('projects_created_by_idx').on(t.createdByUserId),
    index('projects_archived_by_idx').on(t.archivedByUserId),
    index('projects_budget_baselined_by_idx').on(t.budgetBaselinedByUserId),
    check('projects_name_length', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'projects_dates_paired',
      sql`(${t.plannedStartOn} is null) = (${t.plannedHandoverOn} is null)`,
    ),
    check(
      'projects_dates_ordered',
      sql`${t.plannedStartOn} is null or ${t.plannedStartOn} <= ${t.plannedHandoverOn}`,
    ),
    check(
      'projects_dates_after_planning',
      sql`${t.status} = 'planning' or ${t.plannedStartOn} is not null`,
    ),
    check(
      'projects_planned_units',
      sql`${t.plannedUnits} is null or ${t.plannedUnits} between 1 and 100000`,
    ),
    check('projects_progress_range', sql`${t.progressPercent} between 0 and 100`),
    check('projects_version_positive', sql`${t.version} >= 1 and ${t.planVersion} >= 1`),
    check(
      'projects_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
    check(
      'projects_budget_baselined_paired',
      sql`(${t.budgetBaselinedAt} is null) = (${t.budgetBaselinedByUserId} is null)`,
    ),
    check(
      'projects_budget_baseline_only_baselined',
      sql`${t.budgetBaselineId} is null or ${t.budgetBaselinedAt} is not null`,
    ),
  ],
)

/** A project is built on these parcels: a row, never a parcel status (spec question 5). */
export const projectParcels = pgTable(
  'project_parcels',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    parcelId: uuid().notNull(),
    linkedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('project_parcels_org_id_unique').on(t.organizationId, t.id),
    unique('project_parcels_project_parcel_unique').on(t.projectId, t.parcelId),
    foreignKey({
      name: 'project_parcels_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    foreignKey({
      name: 'project_parcels_parcel_fk',
      columns: [t.organizationId, t.parcelId],
      foreignColumns: [parcels.organizationId, parcels.id],
    }),
    // Land's archive check and the parcel page.
    index('project_parcels_org_parcel_idx').on(t.organizationId, t.parcelId),
    index('project_parcels_linked_by_idx').on(t.linkedByUserId),
  ],
)

/** "Block A", "Zone 1": archived, never deleted (slice 2's diary and Sales' blocks point here). */
export const projectAreas = pgTable(
  'project_areas',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    sortOrder: integer().notNull().default(0),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('project_areas_org_id_unique').on(t.organizationId, t.id),
    unique('project_areas_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'project_areas_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    uniqueIndex('project_areas_project_name_unique')
      .on(t.projectId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index('project_areas_org_project_idx').on(t.organizationId, t.projectId),
    check('project_areas_name_length', sql`char_length(${t.name}) between 1 and 40`),
    check('project_areas_not_site_wide', sql`lower(${t.name}) <> 'site-wide'`),
  ],
)

/** One row per present phase from the fixed catalog (spec question 2). */
export const projectPhases = pgTable(
  'project_phases',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    phase: projectPhase().notNull(),
    /** The baseline: editable only while the project is in planning. */
    plannedStartOn: date({ mode: 'string' }),
    plannedEndOn: date({ mode: 'string' }),
    /** Follow the %: set on the first move above 0, and on reaching 100. */
    actualStartOn: date({ mode: 'string' }),
    actualEndOn: date({ mode: 'string' }),
    percentComplete: smallint().notNull().default(0),
    /** Slice 3: Σ its BoQ items' amounts, written with every item change (checked at commit). */
    budget: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    /** The budget when it was kept as the original (once; 0 for a phase added after). */
    originalBudget: numeric({ precision: 14, scale: 2 }),
    updatedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('project_phases_org_id_unique').on(t.organizationId, t.id),
    // Milestones now, BoQ items and PO lines later: (organization_id, project_id, phase_id).
    unique('project_phases_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('project_phases_project_phase_unique').on(t.projectId, t.phase),
    foreignKey({
      name: 'project_phases_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    index('project_phases_org_project_idx').on(t.organizationId, t.projectId),
    index('project_phases_updated_by_idx').on(t.updatedByUserId),
    check(
      'project_phases_percent_step',
      sql`${t.percentComplete} between 0 and 100 and ${t.percentComplete} % 5 = 0`,
    ),
    check(
      'project_phases_planned_dates',
      sql`(${t.plannedStartOn} is null) = (${t.plannedEndOn} is null) and (${t.plannedStartOn} is null or ${t.plannedStartOn} <= ${t.plannedEndOn})`,
    ),
    check('project_phases_budget_not_negative', sql`${t.budget} >= 0`),
    check(
      'project_phases_original_budget_not_negative',
      sql`${t.originalBudget} is null or ${t.originalBudget} >= 0`,
    ),
    check(
      'project_phases_actual_end',
      sql`${t.actualEndOn} is null or (${t.percentComplete} = 100 and ${t.actualStartOn} is not null and ${t.actualStartOn} <= ${t.actualEndOn})`,
    ),
  ],
)

/** A dated checkpoint inside a phase; its status is worked out, never stored. */
export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    phaseId: uuid().notNull(),
    name: text().notNull(),
    /** The baseline: editable only while the project is in planning. */
    plannedOn: date({ mode: 'string' }).notNull(),
    forecastOn: date({ mode: 'string' }).notNull(),
    doneOn: date({ mode: 'string' }),
    doneByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    doneRecordedAt: timestamptz(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('project_milestones_org_id_unique').on(t.organizationId, t.id),
    // R2's construction-linked payment plans point here with (organization_id, project_id, id).
    unique('project_milestones_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'project_milestones_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    // Restrict: a phase with milestones can't be removed.
    foreignKey({
      name: 'project_milestones_phase_fk',
      columns: [t.organizationId, t.projectId, t.phaseId],
      foreignColumns: [projectPhases.organizationId, projectPhases.projectId, projectPhases.id],
    }).onDelete('restrict'),
    index('project_milestones_org_project_idx').on(t.organizationId, t.projectId),
    index('project_milestones_phase_idx').on(t.phaseId),
    // Home's queue and panel, and the late search.
    index('project_milestones_org_forecast_idx')
      .on(t.organizationId, t.forecastOn)
      .where(sql`${t.doneOn} is null`),
    index('project_milestones_org_planned_idx')
      .on(t.organizationId, t.plannedOn)
      .where(sql`${t.doneOn} is null`),
    index('project_milestones_done_by_idx').on(t.doneByUserId),
    index('project_milestones_created_by_idx').on(t.createdByUserId),
    check('project_milestones_name_length', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'project_milestones_done_fields',
      sql`(${t.doneOn} is null and ${t.doneByUserId} is null and ${t.doneRecordedAt} is null) or (${t.doneOn} is not null and ${t.doneByUserId} is not null and ${t.doneRecordedAt} is not null)`,
    ),
  ],
)

/** Files behind a milestone marked done. Append-only; Undo and Reopen keep them. */
export const milestoneEvidence = pgTable(
  'milestone_evidence',
  {
    id: id(),
    organizationId: org(),
    milestoneId: uuid().notNull(),
    fileId: uuid().notNull(),
    addedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('milestone_evidence_org_id_unique').on(t.organizationId, t.id),
    unique('milestone_evidence_file_unique').on(t.fileId),
    foreignKey({
      name: 'milestone_evidence_milestone_fk',
      columns: [t.organizationId, t.milestoneId],
      foreignColumns: [projectMilestones.organizationId, projectMilestones.id],
    }),
    foreignKey({
      name: 'milestone_evidence_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    index('milestone_evidence_org_milestone_idx').on(t.organizationId, t.milestoneId),
    index('milestone_evidence_added_by_idx').on(t.addedByUserId),
  ],
)
