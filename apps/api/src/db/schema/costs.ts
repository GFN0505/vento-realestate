import {
  BASELINE_TRIGGERS,
  type BaselinePhases,
  MATERIAL_GROUPS,
  RATE_SOURCES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { vendorProfiles } from './contacts'
import { importJobs } from './imports'
import { organizations } from './organization'
import { purchaseOrderLines } from './procurement'
import { projectAreas, projectPhases, projects } from './projects'

// Projects & site, slice 3 (plan §4): the material library and the BoQ. Organization-scoped with
// composite same-organization keys (decision 0012). Materials and rates are organization-wide
// (no company); a BoQ item reaches its company and scope through its project. Phase budgets are
// stored sums of the items, checked at commit (0035, decision 0034).

export const materialGroup = pgEnum('material_group', MATERIAL_GROUPS)
export const rateSource = pgEnum('rate_source', RATE_SOURCES)
export const baselineTrigger = pgEnum('baseline_trigger', BASELINE_TRIGGERS)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

/** purchase_order_lines (organization_id, id), typed so the two files' keys don't cycle in TS. */
const poLineKey = (): [AnyPgColumn, AnyPgColumn] => [
  purchaseOrderLines.organizationId,
  purchaseOrderLines.id,
]

/** Master data: archived, never deleted. Its unit is fixed once a rate or item points at it. */
export const materials = pgTable(
  'materials',
  {
    id: id(),
    organizationId: org(),
    name: text().notNull(),
    unit: text().notNull(),
    group: materialGroup().notNull(),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    archivedAt: timestamptz(),
    archivedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('materials_org_id_unique').on(t.organizationId, t.id),
    uniqueIndex('materials_org_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index('materials_org_group_idx')
      .on(t.organizationId, t.group)
      .where(sql`${t.archivedAt} is null`),
    index('materials_created_by_idx').on(t.createdByUserId),
    index('materials_archived_by_idx').on(t.archivedByUserId),
    check('materials_name_length', sql`char_length(${t.name}) between 2 and 80`),
    check('materials_unit_length', sql`char_length(${t.unit}) between 1 and 16`),
    check('materials_version_positive', sql`${t.version} >= 1`),
    check(
      'materials_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
  ],
)

/** A dated NGN price. Append-only: a wrong one is withdrawn with a reason, never edited. */
export const materialRates = pgTable(
  'material_rates',
  {
    id: id(),
    organizationId: org(),
    materialId: uuid().notNull(),
    rate: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    rateOn: date({ mode: 'string' }).notNull(),
    source: rateSource().notNull(),
    /** A typed name, or the vendor's name when `vendor_id` is set (slice 4). */
    supplierName: text(),
    /** The vendor the quote came from (slice 4): the contact's id, through its vendor profile. */
    vendorId: uuid(),
    /** A `po` rate's PO line (slice 4 PR 4); only `po` rates have one. */
    purchaseOrderLineId: uuid(),
    note: text(),
    enteredByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    withdrawnAt: timestamptz(),
    withdrawnByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    withdrawnReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('material_rates_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'material_rates_material_fk',
      columns: [t.organizationId, t.materialId],
      foreignColumns: [materials.organizationId, materials.id],
    }),
    foreignKey({
      name: 'material_rates_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    // Typed: purchase_order_lines points back at materials and boq_items through this file.
    foreignKey({
      name: 'material_rates_po_line_fk',
      columns: [t.organizationId, t.purchaseOrderLineId],
      foreignColumns: poLineKey(),
    }),
    unique('material_rates_po_line_unique').on(t.purchaseOrderLineId),
    check(
      'material_rates_po_line',
      sql`(${t.source} = 'po') = (${t.purchaseOrderLineId} is not null)`,
    ),
    // A vendor's latest price per material (the PO's rate pre-fill and vendor picker).
    index('material_rates_vendor_idx')
      .on(t.organizationId, t.vendorId, t.materialId, t.rateOn.desc(), t.createdAt.desc())
      .where(sql`${t.withdrawnAt} is null`),
    // Latest and the 6-month line: the live rates, newest first.
    index('material_rates_latest_idx')
      .on(t.organizationId, t.materialId, t.rateOn.desc(), t.createdAt.desc())
      .where(sql`${t.withdrawnAt} is null`),
    // The material sheet's full history, withdrawn ones included.
    index('material_rates_history_idx').on(t.organizationId, t.materialId, t.rateOn.desc()),
    index('material_rates_entered_by_idx').on(t.enteredByUserId),
    index('material_rates_withdrawn_by_idx').on(t.withdrawnByUserId),
    check('material_rates_rate_positive', sql`${t.rate} > 0`),
    check('material_rates_currency_ngn', sql`${t.currency} = 'NGN'`),
    check(
      'material_rates_quote_supplier',
      sql`${t.source} <> 'quote' or ${t.supplierName} is not null`,
    ),
    // A vendor's price carries its name as the supplier, so typed and linked rows read alike.
    check(
      'material_rates_vendor_named',
      sql`${t.vendorId} is null or ${t.supplierName} is not null`,
    ),
    check(
      'material_rates_supplier_length',
      sql`${t.supplierName} is null or char_length(${t.supplierName}) between 2 and 120`,
    ),
    check('material_rates_note_length', sql`${t.note} is null or char_length(${t.note}) <= 300`),
    // On or before the Lagos day it was entered, and not absurdly old.
    check(
      'material_rates_rate_on_past',
      sql`${t.rateOn} <= (${t.createdAt} at time zone 'Africa/Lagos')::date`,
    ),
    check('material_rates_rate_on_floor', sql`${t.rateOn} >= date '2000-01-01'`),
    check(
      'material_rates_withdrawn_fields',
      sql`(${t.withdrawnAt} is null and ${t.withdrawnByUserId} is null and ${t.withdrawnReason} is null) or (${t.withdrawnAt} is not null and ${t.withdrawnByUserId} is not null and char_length(${t.withdrawnReason}) between 3 and 300)`,
    ),
  ],
)

/** A line of a project's bill of quantities, in one of its phases. Before VAT, in NGN. */
export const boqItems = pgTable(
  'boq_items',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    phaseId: uuid().notNull(),
    areaId: uuid(),
    materialId: uuid(),
    /** The import that added it (PR 2): Undo removes exactly these. */
    importJobId: uuid(),
    /**
     * The phone-made id of the add that made it (decision 0038): a retried add, even one that
     * waited for approval, finds this item instead of adding a second (security L7).
     */
    changeId: uuid(),
    itemRef: text(),
    section: text(),
    description: text().notNull(),
    specification: text(),
    unit: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    rate: numeric({ precision: 14, scale: 2 }).notNull(),
    /** round(quantity × rate, 2): stored, and checked by the database. */
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    /** Position within its phase. */
    sortOrder: integer().notNull(),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('boq_items_org_id_unique').on(t.organizationId, t.id),
    // Slice 4's PO lines point here with (organization_id, project_id, id).
    unique('boq_items_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('boq_items_org_change_id_unique').on(t.organizationId, t.changeId),
    foreignKey({
      name: 'boq_items_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    // Restrict: a phase with items can't be removed.
    foreignKey({
      name: 'boq_items_phase_fk',
      columns: [t.organizationId, t.projectId, t.phaseId],
      foreignColumns: [projectPhases.organizationId, projectPhases.projectId, projectPhases.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'boq_items_area_fk',
      columns: [t.organizationId, t.projectId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.projectId, projectAreas.id],
    }),
    foreignKey({
      name: 'boq_items_material_fk',
      columns: [t.organizationId, t.materialId],
      foreignColumns: [materials.organizationId, materials.id],
    }),
    foreignKey({
      name: 'boq_items_import_job_fk',
      columns: [t.organizationId, t.projectId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.projectId, importJobs.id],
    }),
    // Undo of an import.
    index('boq_items_org_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    // The BoQ tab: phase order, then position (also serves the project and phase keys).
    index('boq_items_phase_order_idx').on(t.organizationId, t.projectId, t.phaseId, t.sortOrder),
    // The rates page and a material's effect on projects.
    index('boq_items_org_material_idx')
      .on(t.organizationId, t.materialId)
      .where(sql`${t.materialId} is not null`),
    index('boq_items_area_idx').on(t.areaId),
    index('boq_items_created_by_idx').on(t.createdByUserId),
    index('boq_items_updated_by_idx').on(t.updatedByUserId),
    check('boq_items_amount', sql`${t.amount} = round(${t.quantity} * ${t.rate}, 2)`),
    check('boq_items_quantity_positive', sql`${t.quantity} > 0`),
    check('boq_items_rate_not_negative', sql`${t.rate} >= 0`),
    check('boq_items_currency_ngn', sql`${t.currency} = 'NGN'`),
    check('boq_items_description_length', sql`char_length(${t.description}) between 2 and 500`),
    check(
      'boq_items_specification_length',
      sql`${t.specification} is null or char_length(${t.specification}) <= 500`,
    ),
    check('boq_items_unit_length', sql`char_length(${t.unit}) between 1 and 16`),
    check(
      'boq_items_item_ref_length',
      sql`${t.itemRef} is null or char_length(${t.itemRef}) <= 20`,
    ),
    check(
      'boq_items_section_length',
      sql`${t.section} is null or char_length(${t.section}) <= 120`,
    ),
    check('boq_items_version_positive', sql`${t.version} >= 1`),
  ],
)

/**
 * Every version of a project's original budget (decision 0038): v1 kept at Start construction or
 * by a person, each later one superseding the last (an owner, with a reason). Append-only; the
 * project points at its current version, and the phases' `original_budget` mirror it.
 */
export const budgetBaselines = pgTable(
  'budget_baselines',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    version: integer().notNull(),
    trigger: baselineTrigger().notNull(),
    /** Σ phases' budgets as kept. */
    total: numeric({ precision: 14, scale: 2 }).notNull(),
    /** `[{ phaseId, phase, budget }]` as kept (shared `baselinePhases`). */
    phases: jsonb().$type<BaselinePhases>().notNull(),
    /** Why it was superseded; only a superseding version has one. */
    reason: text(),
    keptByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('budget_baselines_org_id_unique').on(t.organizationId, t.id),
    // The project's pointer uses (organization_id, project_id, id): only its own versions.
    unique('budget_baselines_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('budget_baselines_project_version_unique').on(t.projectId, t.version),
    foreignKey({
      name: 'budget_baselines_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    // The history, newest first.
    index('budget_baselines_org_project_version_idx').on(
      t.organizationId,
      t.projectId,
      t.version.desc(),
    ),
    index('budget_baselines_kept_by_idx').on(t.keptByUserId),
    check('budget_baselines_version_positive', sql`${t.version} >= 1`),
    check('budget_baselines_total_not_negative', sql`${t.total} >= 0`),
    // v1 is kept; every later version supersedes (and only those have a reason).
    check(
      'budget_baselines_trigger_version',
      sql`(${t.version} = 1) = (${t.trigger}::text <> 'superseded')`,
    ),
    check(
      'budget_baselines_reason',
      sql`(${t.trigger}::text = 'superseded') = (${t.reason} is not null)
        and (${t.reason} is null or char_length(${t.reason}) between 10 and 300)`,
    ),
    check('budget_baselines_phases_array', sql`jsonb_typeof(${t.phases}) = 'array'`),
  ],
)
