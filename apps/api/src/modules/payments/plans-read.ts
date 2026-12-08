import {
  hasPermission,
  type listPlanTemplatesInput,
  type OfferedPlanTemplate,
  type PlanTemplateList,
  type PlanTemplateRow,
  type PlanTemplatesForProject,
} from '@vento/shared'
import { and, asc, eq, exists, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { paymentPlanTemplateProjects, paymentPlanTemplates, projects } from '@/db/schema'
import { pageOffset } from '@/lib/paginate'
import { loadProject } from '@/modules/projects/project-access'

// Reading payment plan templates (plan §7 `plans-read.ts`). Templates are organization-wide: every
// member with Sales view sees the list. Which projects a template names are shown by name; a
// project-limited member still sees the template (it's settings, not project data), and the
// project names are those of the organization's own projects only.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>
export type TemplateRecord = typeof paymentPlanTemplates.$inferSelect

/** Settings edit with every company and project: Owner and Admin by default. */
export function canEditTemplates(ctx: Pick<ServiceContext, 'member'>): boolean {
  return (
    hasPermission(ctx.member.permissions, 'settings', 'edit') &&
    ctx.member.entityIds === null &&
    ctx.member.projectIds === null
  )
}

/**
 * How many subscriptions used each template ("In use · 33"). Nothing records a template's use
 * until Sales slice 3 adds `subscriptions.plan_template_id`; that PR counts it here.
 */
export async function inUseCounts(
  _db: DbOrTx,
  _organizationId: string,
  _templateIds: readonly string[],
): Promise<Map<string, number>> {
  return new Map()
}

async function projectsOf(db: DbOrTx, organizationId: string, templateIds: readonly string[]) {
  const byTemplate = new Map<string, { id: string; name: string }[]>()
  if (templateIds.length === 0) return byTemplate
  const rows = await db
    .select({
      templateId: paymentPlanTemplateProjects.templateId,
      id: projects.id,
      name: projects.name,
    })
    .from(paymentPlanTemplateProjects)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, paymentPlanTemplateProjects.organizationId),
        eq(projects.id, paymentPlanTemplateProjects.projectId),
      ),
    )
    .where(
      and(
        eq(paymentPlanTemplateProjects.organizationId, organizationId),
        inArray(paymentPlanTemplateProjects.templateId, [...templateIds]),
      ),
    )
    .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id))
  for (const r of rows) {
    const list = byTemplate.get(r.templateId) ?? []
    list.push({ id: r.id, name: r.name })
    byTemplate.set(r.templateId, list)
  }
  return byTemplate
}

/** Rows in the shape the contract gives, with their projects and "In use" counts. */
export async function toTemplateRows(
  db: DbOrTx,
  organizationId: string,
  records: readonly TemplateRecord[],
): Promise<PlanTemplateRow[]> {
  const ids = records.map((r) => r.id)
  const [chosen, inUse] = await Promise.all([
    projectsOf(db, organizationId, ids),
    inUseCounts(db, organizationId, ids),
  ])
  return records.map((r) => ({
    id: r.id,
    name: r.name,
    depositMinPercent: r.depositMinPercent,
    maxMonths: r.maxMonths,
    priceChangePercent: r.priceChangePercent,
    allProjects: r.allProjects,
    projects: r.allProjects ? [] : (chosen.get(r.id) ?? []),
    isDefault: r.isDefault,
    retiredAt: r.retiredAt?.toISOString() ?? null,
    inUse: inUse.get(r.id) ?? 0,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }))
}

export async function templateRow(
  db: DbOrTx,
  organizationId: string,
  record: TemplateRecord,
): Promise<PlanTemplateRow> {
  const [row] = await toTemplateRows(db, organizationId, [record])
  if (!row) throw new Error('Template row missing')
  return row
}

const byName = [asc(sql`lower(${paymentPlanTemplates.name})`), asc(paymentPlanTemplates.id)]

/** Live (the default) or retired templates, A–Z. */
export async function listPlanTemplates(
  ctx: ReadCtx,
  input: z.output<typeof listPlanTemplatesInput>,
): Promise<PlanTemplateList> {
  const where = and(
    eq(paymentPlanTemplates.organizationId, ctx.organizationId),
    input.status === 'live'
      ? isNull(paymentPlanTemplates.retiredAt)
      : isNotNull(paymentPlanTemplates.retiredAt),
  )
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db
    .select({ t: paymentPlanTemplates, total: sql<number>`count(*) over ()::int` })
    .from(paymentPlanTemplates)
    .where(where)
    .orderBy(...byName)
    .limit(limit)
    .offset(offset)
  return {
    items: await toTemplateRows(
      ctx.db,
      ctx.organizationId,
      rows.map((r) => r.t),
    ),
    page: input.page,
    pageSize: input.pageSize,
    total: rows[0]?.total ?? 0,
    can: { edit: canEditTemplates(ctx) },
  }
}

/** Live and offered on the project: all projects, or the project is one of its chosen ones. */
function offeredOn(organizationId: string, projectId: string): SQL {
  return and(
    eq(paymentPlanTemplates.organizationId, organizationId),
    isNull(paymentPlanTemplates.retiredAt),
    or(
      eq(paymentPlanTemplates.allProjects, true),
      exists(
        sql`select 1 from ${paymentPlanTemplateProjects} p
          where p.organization_id = ${qualified(paymentPlanTemplates.organizationId)}
            and p.template_id = ${qualified(paymentPlanTemplates.id)}
            and p.project_id = ${projectId}`,
      ),
    ),
  ) as SQL
}

/**
 * The templates offered on a project, A–Z, and the one the plan step selects: the default when
 * it's offered, else the first by name. The project must be in the viewer's scope (NOT_FOUND).
 * Sales slice 3 calls it through `payments/seam.ts`, inside its own transaction.
 */
export async function offeredOnProject(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  projectId: string,
): Promise<PlanTemplatesForProject> {
  const project = await loadProject(db, ctx, projectId)
  const rows = await db
    .select()
    .from(paymentPlanTemplates)
    .where(offeredOn(ctx.organizationId, project.id))
    .orderBy(...byName)
  const templates: OfferedPlanTemplate[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    depositMinPercent: r.depositMinPercent,
    maxMonths: r.maxMonths,
    priceChangePercent: r.priceChangePercent,
    isDefault: r.isDefault,
    version: r.version,
  }))
  const chosen = templates.find((t) => t.isDefault) ?? templates[0] ?? null
  return { templates, defaultId: chosen?.id ?? null }
}
