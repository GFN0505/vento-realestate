import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { organizations } from './organization'
import { projects } from './projects'

// Payments & collections, slice 1 (plan §2–§3). Organization-scoped with composite
// same-organization keys (decision 0012). Templates are organization-wide (no entity_id): a
// subscription copies their values when it's created (decision 0042), so editing one never
// changes a sale. Schedule rows (Sales slice 3) and receipts (slice 2) come in later migrations.

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** "24 months": the deposit, months and price change a sale may use. Retired, deleted only unused. */
export const paymentPlanTemplates = pgTable(
  'payment_plan_templates',
  {
    id: id(),
    organizationId: org(),
    name: text().notNull(),
    /** Sales may take more, never less. 100 with 0 months is an outright plan. */
    depositMinPercent: numeric({ precision: 5, scale: 2 }).notNull(),
    /** Sales may pick fewer, never more. */
    maxMonths: smallint().notNull(),
    /** On the price after discount, rounded to the naira by Sales (question 4). */
    priceChangePercent: numeric({ precision: 5, scale: 2 }).notNull().default('0.00'),
    /** Offered on every project, or only those in payment_plan_template_projects. */
    allProjects: boolean().notNull().default(true),
    isDefault: boolean().notNull().default(false),
    retiredAt: timestamptz(),
    retiredByUserId: byUser(),
    version: integer().notNull().default(1),
    /** Null for the starter plans every organization gets (System). */
    createdByUserId: byUser(),
    ...timestamps,
  },
  (t) => [
    unique('payment_plan_templates_org_id_unique').on(t.organizationId, t.id),
    // Exactly one live default: at most one here; retiring or deleting it is refused.
    uniqueIndex('payment_plan_templates_one_default')
      .on(t.organizationId)
      .where(sql`${t.isDefault} and ${t.retiredAt} is null`),
    uniqueIndex('payment_plan_templates_live_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.retiredAt} is null`),
    index('payment_plan_templates_org_list_idx').on(t.organizationId, t.retiredAt, t.name),
    index('payment_plan_templates_created_by_idx').on(t.createdByUserId),
    index('payment_plan_templates_retired_by_idx').on(t.retiredByUserId),
    check('payment_plan_templates_name_length', sql`char_length(${t.name}) between 2 and 40`),
    check('payment_plan_templates_deposit_range', sql`${t.depositMinPercent} between 1 and 100`),
    check('payment_plan_templates_months_range', sql`${t.maxMonths} between 0 and 120`),
    check(
      'payment_plan_templates_outright',
      sql`${t.maxMonths} > 0 or ${t.depositMinPercent} = 100`,
    ),
    check(
      'payment_plan_templates_price_change_range',
      sql`${t.priceChangePercent} between -20 and 30`,
    ),
    check(
      'payment_plan_templates_retired_by_only_retired',
      sql`${t.retiredByUserId} is null or ${t.retiredAt} is not null`,
    ),
    check(
      'payment_plan_templates_default_live',
      sql`not (${t.isDefault} and ${t.retiredAt} is not null)`,
    ),
    check('payment_plan_templates_version_positive', sql`${t.version} >= 1`),
  ],
)

/** The projects a template is offered on when it isn't offered on all of them. */
export const paymentPlanTemplateProjects = pgTable(
  'payment_plan_template_projects',
  {
    id: id(),
    organizationId: org(),
    templateId: uuid().notNull(),
    projectId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_plan_template_projects_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'payment_plan_template_projects_template_fk',
      columns: [t.organizationId, t.templateId],
      foreignColumns: [paymentPlanTemplates.organizationId, paymentPlanTemplates.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'payment_plan_template_projects_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('restrict'),
    unique('payment_plan_template_projects_unique').on(t.templateId, t.projectId),
    // "Offered on a project": the plan step and the price sheet's plan cards.
    index('payment_plan_template_projects_org_project_idx').on(t.organizationId, t.projectId),
  ],
)
