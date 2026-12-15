import {
  FINISH_STATES,
  PRICE_CHARGE_BASES,
  PRICE_CHARGE_DUES,
  PRICE_LIST_APPROVAL_BASES,
  PRICE_LIST_STATUSES,
  UNIT_KINDS,
  UNIT_STATUSES,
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
import { approvalRequests } from './approvals'
import { users } from './auth'
import { importJobs } from './imports'
import { organizations } from './organization'
import { projectAreas, projects } from './projects'

// Sales & CRM, slice 1 (plan §3). Organization-scoped with composite same-organization keys
// (decision 0012). Units, types and price lists belong to a project and have no entity_id: they
// reach scope through the project (projectScope). Every child key carries project_id, so a price
// can't name another project's type or unit. List prices are never stored (decision 0040).

export const unitKind = pgEnum('unit_kind', UNIT_KINDS)
export const finishState = pgEnum('finish_state', FINISH_STATES)
export const unitStatus = pgEnum('unit_status', UNIT_STATUSES)
export const priceListStatus = pgEnum('price_list_status', PRICE_LIST_STATUSES)
export const priceChargeBasis = pgEnum('price_charge_basis', PRICE_CHARGE_BASES)
export const priceChargeDue = pgEnum('price_charge_due', PRICE_CHARGE_DUES)
export const priceListApprovalBasis = pgEnum('price_list_approval_basis', PRICE_LIST_APPROVAL_BASES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** "3-bed terrace": a project's kind of unit, priced by price lists. */
export const unitTypes = pgTable(
  'unit_types',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    kind: unitKind().notNull(),
    bedrooms: smallint(),
    /** Units copy it when created; a later edit doesn't change them. */
    sizeSqm: numeric({ precision: 10, scale: 2 }).notNull(),
    /** Optional (design price-sheet.md §7.3): null is "not stated". */
    finishState: finishState(),
    createdByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('unit_types_org_id_unique').on(t.organizationId, t.id),
    unique('unit_types_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'unit_types_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    uniqueIndex('unit_types_project_name_unique').on(t.projectId, sql`lower(${t.name})`),
    index('unit_types_org_project_idx').on(t.organizationId, t.projectId),
    index('unit_types_created_by_idx').on(t.createdByUserId),
    check('unit_types_name_length', sql`char_length(${t.name}) between 2 and 60`),
    check(
      'unit_types_bedrooms_range',
      sql`${t.bedrooms} is null or ${t.bedrooms} between 0 and 20`,
    ),
    check('unit_types_size_positive', sql`${t.sizeSqm} > 0`),
  ],
)

/** A plot, house, flat or shop the developer sells: archived, never deleted. */
export const units = pgTable(
  'units',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    /** One of the project's areas ("Block A"); null for none. */
    areaId: uuid(),
    unitTypeId: uuid().notNull(),
    /** "A-14": unique per project ignoring case, archived units included (question 5). */
    number: text().notNull(),
    sizeSqm: numeric({ precision: 10, scale: 2 }).notNull(),
    status: unitStatus().notNull().default('available'),
    notes: text(),
    version: integer().notNull().default(1),
    createdByUserId: byUser().notNull(),
    archivedAt: timestamptz(),
    archivedByUserId: byUser(),
    /** The sales register import that created it (decision 0048); null otherwise. */
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('units_org_id_unique').on(t.organizationId, t.id),
    // Sales slice 5 (decision 0048): the import that created it; never changes (0072).
    // The import that created it, on the same project (decision 0048).
    foreignKey({
      name: 'units_import_job_fk',
      columns: [t.organizationId, t.projectId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.projectId, importJobs.id],
    }),
    index('units_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    // Prices now, reservations and subscriptions later: (organization_id, project_id, unit_id).
    unique('units_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'units_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    foreignKey({
      name: 'units_area_fk',
      columns: [t.organizationId, t.projectId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.projectId, projectAreas.id],
    }),
    foreignKey({
      name: 'units_type_fk',
      columns: [t.organizationId, t.projectId, t.unitTypeId],
      foreignColumns: [unitTypes.organizationId, unitTypes.projectId, unitTypes.id],
    }).onDelete('restrict'),
    uniqueIndex('units_project_number_unique').on(t.projectId, sql`lower(${t.number})`),
    // The grid, the counts and Home.
    index('units_org_project_status_idx')
      .on(t.organizationId, t.projectId, t.status)
      .where(sql`${t.archivedAt} is null`),
    index('units_org_project_type_idx').on(t.organizationId, t.projectId, t.unitTypeId),
    index('units_org_project_area_idx').on(t.organizationId, t.projectId, t.areaId),
    index('units_org_updated_idx').on(t.organizationId, t.updatedAt),
    index('units_created_by_idx').on(t.createdByUserId),
    index('units_archived_by_idx').on(t.archivedByUserId),
    check('units_number_format', sql`${t.number} ~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,11}$'`),
    check('units_size_positive', sql`${t.sizeSqm} > 0`),
    check('units_notes_length', sql`${t.notes} is null or char_length(${t.notes}) <= 300`),
    check('units_version_positive', sql`${t.version} >= 1`),
    check(
      'units_archived_unsold',
      sql`${t.archivedAt} is null or ${t.status} in ('available', 'not_released')`,
    ),
    check(
      'units_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
  ],
)

/** A project's prices from a date: draft until approved, then never changed (decision 0040). */
export const priceLists = pgTable(
  'price_lists',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    effectiveFrom: date({ mode: 'string' }).notNull(),
    status: priceListStatus().notNull().default('draft'),
    note: text(),
    version: integer().notNull().default(1),
    createdByUserId: byUser().notNull(),
    approvalBasis: priceListApprovalBasis(),
    approvalRequestId: uuid(),
    approvedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('price_lists_org_id_unique').on(t.organizationId, t.id),
    unique('price_lists_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'price_lists_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    foreignKey({
      name: 'price_lists_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    uniqueIndex('price_lists_one_draft').on(t.projectId).where(sql`${t.status} = 'draft'`),
    // Two approved lists never share a date; also the current-list lookup (decision 0040).
    uniqueIndex('price_lists_approved_date_unique')
      .on(t.organizationId, t.projectId, t.effectiveFrom)
      .where(sql`${t.status} = 'approved'`),
    index('price_lists_org_project_created_idx').on(t.organizationId, t.projectId, t.createdAt),
    index('price_lists_approval_request_idx').on(t.approvalRequestId),
    index('price_lists_created_by_idx').on(t.createdByUserId),
    check('price_lists_name_length', sql`char_length(${t.name}) between 2 and 60`),
    check('price_lists_note_length', sql`${t.note} is null or char_length(${t.note}) <= 300`),
    check('price_lists_version_positive', sql`${t.version} >= 1`),
    check(
      'price_lists_approved_paired',
      sql`(${t.status} = 'approved') = (${t.approvedAt} is not null) and (${t.status} = 'approved') = (${t.approvalBasis} is not null)`,
    ),
    check(
      'price_lists_rule_has_request',
      sql`${t.approvalBasis} is distinct from 'rule' or ${t.approvalRequestId} is not null`,
    ),
  ],
)

/** One price on a list: a type's, or one unit's own (a corner plot's premium). NGN only. */
export const priceListPrices = pgTable(
  'price_list_prices',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    priceListId: uuid().notNull(),
    unitTypeId: uuid(),
    unitId: uuid(),
    price: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    ...timestamps,
  },
  (t) => [
    unique('price_list_prices_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'price_list_prices_list_fk',
      columns: [t.organizationId, t.projectId, t.priceListId],
      foreignColumns: [priceLists.organizationId, priceLists.projectId, priceLists.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'price_list_prices_type_fk',
      columns: [t.organizationId, t.projectId, t.unitTypeId],
      foreignColumns: [unitTypes.organizationId, unitTypes.projectId, unitTypes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'price_list_prices_unit_fk',
      columns: [t.organizationId, t.projectId, t.unitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    uniqueIndex('price_list_prices_list_type_unique')
      .on(t.priceListId, t.unitTypeId)
      .where(sql`${t.unitTypeId} is not null`),
    uniqueIndex('price_list_prices_list_unit_unique')
      .on(t.priceListId, t.unitId)
      .where(sql`${t.unitId} is not null`),
    // Reading or replacing a list's prices.
    index('price_list_prices_org_list_idx').on(t.organizationId, t.priceListId),
    index('price_list_prices_org_unit_idx').on(t.organizationId, t.unitId),
    index('price_list_prices_org_type_idx').on(t.organizationId, t.unitTypeId),
    check('price_list_prices_one_subject', sql`num_nonnulls(${t.unitTypeId}, ${t.unitId}) = 1`),
    check('price_list_prices_positive', sql`${t.price} > 0`),
    check('price_list_prices_ngn', sql`${t.currency} = 'NGN'`),
  ],
)

/** A charge on top of the price: fixed ₦ or a % of it, due with the deposit or the last instalment. */
export const priceListCharges = pgTable(
  'price_list_charges',
  {
    id: id(),
    organizationId: org(),
    priceListId: uuid().notNull(),
    position: smallint().notNull(),
    name: text().notNull(),
    basis: priceChargeBasis().notNull(),
    amount: numeric({ precision: 14, scale: 2 }),
    percent: numeric({ precision: 7, scale: 4 }),
    currency: char({ length: 3 }).notNull().default('NGN'),
    due: priceChargeDue().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('price_list_charges_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'price_list_charges_list_fk',
      columns: [t.organizationId, t.priceListId],
      foreignColumns: [priceLists.organizationId, priceLists.id],
    }).onDelete('cascade'),
    unique('price_list_charges_list_position_unique').on(t.priceListId, t.position),
    check('price_list_charges_position_range', sql`${t.position} between 1 and 10`),
    check('price_list_charges_name_length', sql`char_length(${t.name}) between 1 and 60`),
    check(
      'price_list_charges_terms',
      sql`(${t.basis} = 'fixed' and ${t.amount} > 0 and ${t.percent} is null) or (${t.basis} = 'percent' and ${t.percent} > 0 and ${t.percent} <= 100 and ${t.amount} is null)`,
    ),
    check('price_list_charges_ngn', sql`${t.currency} = 'NGN'`),
  ],
)

/** One row per organization once saved; a missing row means the defaults. */
export const salesSettings = pgTable(
  'sales_settings',
  {
    id: id(),
    organizationId: org(),
    /** Discounts up to this need no approval (slice 3). A product setting, not a statutory rule. */
    discountLimitPercent: numeric({ precision: 5, scale: 2 }).notNull().default('5.00'),
    /** Slice 3: a reservation holds a unit this long. */
    holdHours: smallint().notNull().default(72),
    /** Slice 3: an offer stands this many days; its deposit is due by then. */
    offerDays: smallint().notNull().default(7),
    /** Owner decision A: a foreign rate this % off the last one goes for approval. */
    fxTolerancePercent: numeric({ precision: 5, scale: 2 }).notNull().default('5.00'),
    /** Owner decision B: active holds per agent, approval holds included. */
    holdLimit: smallint().notNull().default(10),
    /** The finish a new unit type starts with (Add units); null = not stated. */
    defaultFinishState: finishState(),
    /** Slice 6: allocation letters from this whole % of cleared money paid. */
    allocationThresholdPercent: smallint().notNull().default(50),
    version: integer().notNull().default(1),
    updatedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('sales_settings_org_id_unique').on(t.organizationId, t.id),
    unique('sales_settings_org_unique').on(t.organizationId),
    index('sales_settings_updated_by_idx').on(t.updatedByUserId),
    check('sales_settings_discount_range', sql`${t.discountLimitPercent} between 0 and 100`),
    check('sales_settings_version_positive', sql`${t.version} >= 1`),
    check('sales_settings_hold_range', sql`${t.holdHours} between 1 and 336`),
    check('sales_settings_offer_range', sql`${t.offerDays} between 1 and 30`),
    check('sales_settings_fx_tolerance_range', sql`${t.fxTolerancePercent} between 0 and 100`),
    check('sales_settings_hold_limit_range', sql`${t.holdLimit} between 1 and 200`),
    check(
      'sales_settings_allocation_threshold_range',
      sql`${t.allocationThresholdPercent} between 1 and 100`,
    ),
  ],
)
