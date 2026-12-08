import {
  type createPlanTemplateInput,
  MAX_LIVE_TEMPLATES,
  type PlanTemplateRow,
  planPercentText,
  STARTER_TEMPLATES,
  type updatePlanTemplateInput,
} from '@vento/shared'
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import {
  auditEvents,
  paymentPlanTemplateProjects,
  paymentPlanTemplates,
  projects,
} from '@/db/schema'
import { conflict, isForeignKeyViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { inUseCounts, type TemplateRecord, templateRow } from './plans-read'

// Payment plan templates (spec *Payment plan template*, plan §2 and §7). Organization-wide; the
// router lets only Settings edit with every company in. Every write takes the organization's
// `plan-templates:<org>` lock first, so the 20-live count, the live-name check and the one-default
// rule can't race; the partial unique indexes are the backstop. Edits never reach a subscription:
// Sales copies the values when it creates one (decision 0042).

type CreateInput = z.output<typeof createPlanTemplateInput>
type UpdateInput = z.output<typeof updatePlanTemplateInput>

const TARGET = 'plan_template'

async function lockTemplates(tx: DbOrTx, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`plan-templates:${organizationId}`}::text, 0))`,
  )
}

async function loadTemplate(tx: DbOrTx, organizationId: string, id: string) {
  const [row] = await tx
    .select()
    .from(paymentPlanTemplates)
    .where(
      and(eq(paymentPlanTemplates.organizationId, organizationId), eq(paymentPlanTemplates.id, id)),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

async function liveCount(tx: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(paymentPlanTemplates)
    .where(
      and(
        eq(paymentPlanTemplates.organizationId, organizationId),
        isNull(paymentPlanTemplates.retiredAt),
      ),
    )
  return row?.n ?? 0
}

async function liveDefault(tx: DbOrTx, organizationId: string) {
  const [row] = await tx
    .select()
    .from(paymentPlanTemplates)
    .where(
      and(
        eq(paymentPlanTemplates.organizationId, organizationId),
        eq(paymentPlanTemplates.isDefault, true),
        isNull(paymentPlanTemplates.retiredAt),
      ),
    )
    .for('update')
  return row ?? null
}

async function assertNameFree(tx: DbOrTx, organizationId: string, name: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: paymentPlanTemplates.id })
    .from(paymentPlanTemplates)
    .where(
      and(
        eq(paymentPlanTemplates.organizationId, organizationId),
        isNull(paymentPlanTemplates.retiredAt),
        sql`lower(${paymentPlanTemplates.name}) = lower(${name})`,
        exceptId ? ne(paymentPlanTemplates.id, exceptId) : undefined,
      ),
    )
    .limit(1)
  if (taken) throw conflict('name_taken', `${name} is already a payment plan.`)
}

function tooMany() {
  return conflict(
    'too_many_templates',
    `Keep up to ${MAX_LIVE_TEMPLATES} live payment plans. Retire one first.`,
  )
}

function pickAnotherDefault(name: string) {
  return conflict('default_retire', `${name} is the default. Pick another default first.`)
}

/** The chosen projects A–Z; NOT_FOUND when one isn't the organization's. */
async function checkProjects(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)]
  const rows = await tx
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), inArray(projects.id, unique)))
  if (rows.length !== unique.length) throw notFound("We couldn't find one of those projects.")
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

async function chosenProjectIds(tx: DbOrTx, organizationId: string, templateId: string) {
  const rows = await tx
    .select({ projectId: paymentPlanTemplateProjects.projectId })
    .from(paymentPlanTemplateProjects)
    .where(
      and(
        eq(paymentPlanTemplateProjects.organizationId, organizationId),
        eq(paymentPlanTemplateProjects.templateId, templateId),
      ),
    )
  return rows.map((r) => r.projectId).sort()
}

async function replaceProjects(
  tx: DbOrTx,
  organizationId: string,
  templateId: string,
  projectIds: readonly string[],
) {
  await tx
    .delete(paymentPlanTemplateProjects)
    .where(
      and(
        eq(paymentPlanTemplateProjects.organizationId, organizationId),
        eq(paymentPlanTemplateProjects.templateId, templateId),
      ),
    )
  if (projectIds.length === 0) return
  await tx
    .insert(paymentPlanTemplateProjects)
    .values(projectIds.map((projectId) => ({ organizationId, templateId, projectId })))
}

/** Takes the default from whoever has it, so the new default can be set (one live default). */
async function clearDefault(tx: DbOrTx, previous: TemplateRecord) {
  await tx
    .update(paymentPlanTemplates)
    .set({ isDefault: false, version: sql`${paymentPlanTemplates.version} + 1` })
    .where(eq(paymentPlanTemplates.id, previous.id))
}

/** Words for the audit trail: "30%", "24 months", "+12%", "All projects" or the names. */
function auditFields(
  t: Pick<TemplateRecord, 'name' | 'depositMinPercent' | 'maxMonths' | 'priceChangePercent'> & {
    isDefault: boolean
  },
  projectNames: readonly string[] | 'all',
) {
  return {
    name: t.name,
    depositMinPercent: planPercentText(t.depositMinPercent),
    maxMonths: t.maxMonths,
    priceChangePercent: planPercentText(t.priceChangePercent),
    projects: projectNames === 'all' ? 'All projects' : projectNames.join(', '),
    isDefault: t.isDefault,
  }
}

function target(t: Pick<TemplateRecord, 'id' | 'name'>) {
  return { type: TARGET, id: t.id, label: t.name }
}

async function lastChangedBy(db: DbOrTx, organizationId: string, id: string): Promise<string> {
  const [row] = await db
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, TARGET),
        eq(auditEvents.targetId, id),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

/** A new template. The organization's first live one becomes the default whatever was asked. */
export async function createPlanTemplate(
  ctx: ServiceContext,
  input: CreateInput,
): Promise<PlanTemplateRow> {
  return ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    if ((await liveCount(tx, ctx.organizationId)) >= MAX_LIVE_TEMPLATES) throw tooMany()
    await assertNameFree(tx, ctx.organizationId, input.name)
    const chosen =
      input.projectIds === 'all'
        ? null
        : await checkProjects(tx, ctx.organizationId, input.projectIds)
    const previous = await liveDefault(tx, ctx.organizationId)
    const isDefault = input.isDefault || previous === null
    if (isDefault && previous) await clearDefault(tx, previous)
    const [row] = await tx
      .insert(paymentPlanTemplates)
      .values({
        organizationId: ctx.organizationId,
        name: input.name,
        depositMinPercent: input.depositMinPercent,
        maxMonths: input.maxMonths,
        priceChangePercent: input.priceChangePercent,
        allProjects: chosen === null,
        isDefault,
        createdByUserId: ctx.user.id,
      })
      .returning()
    if (!row) throw new Error('Template insert returned nothing')
    if (chosen) {
      await replaceProjects(
        tx,
        ctx.organizationId,
        row.id,
        chosen.map((p) => p.id),
      )
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.created',
      actor: actorOf(ctx),
      target: target(row),
      after: auditFields(row, chosen ? chosen.map((p) => p.name) : 'all'),
      metadata:
        isDefault && previous
          ? { previousDefaultId: previous.id, previousDefaultName: previous.name }
          : null,
    })
    return templateRow(tx, ctx.organizationId, row)
  })
}

/** Replaces a live template's values whole. The version must be the one the sheet loaded. */
export async function updatePlanTemplate(
  ctx: ServiceContext,
  input: UpdateInput,
): Promise<PlanTemplateRow> {
  return ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    const row = await loadTemplate(tx, ctx.organizationId, input.id)
    if (row.version !== input.expectedVersion) {
      const name = await lastChangedBy(tx, ctx.organizationId, row.id)
      throw conflict(
        'stale',
        `${name} changed ${row.name} a moment ago. Check the latest, then save again.`,
        { changedByName: name },
      )
    }
    if (row.retiredAt) throw conflict('template_retired', `Restore ${row.name} first.`)
    if (row.isDefault && !input.isDefault) throw pickAnotherDefault(row.name)
    await assertNameFree(tx, ctx.organizationId, input.name, row.id)
    const chosen =
      input.projectIds === 'all'
        ? null
        : await checkProjects(tx, ctx.organizationId, input.projectIds)
    const beforeIds = row.allProjects
      ? null
      : await chosenProjectIds(tx, ctx.organizationId, row.id)
    const afterIds = chosen ? chosen.map((p) => p.id).sort() : null
    const projectsChanged = JSON.stringify(beforeIds) !== JSON.stringify(afterIds)
    const before = auditFields(row, beforeIds === null ? 'all' : await namesOf(tx, ctx, beforeIds))
    const after = auditFields(input, chosen ? chosen.map((p) => p.name) : 'all')
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) =>
      k === 'projects' ? projectsChanged : before[k] !== after[k],
    )
    if (changed.length === 0) return templateRow(tx, ctx.organizationId, row)
    const previous =
      input.isDefault && !row.isDefault ? await liveDefault(tx, ctx.organizationId) : null
    if (previous) await clearDefault(tx, previous)
    const [updated] = await tx
      .update(paymentPlanTemplates)
      .set({
        name: input.name,
        depositMinPercent: input.depositMinPercent,
        maxMonths: input.maxMonths,
        priceChangePercent: input.priceChangePercent,
        allProjects: chosen === null,
        isDefault: input.isDefault,
        version: sql`${paymentPlanTemplates.version} + 1`,
      })
      .where(eq(paymentPlanTemplates.id, row.id))
      .returning()
    if (!updated) throw new Error('Template update returned nothing')
    if (projectsChanged) await replaceProjects(tx, ctx.organizationId, row.id, afterIds ?? [])
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.updated',
      actor: actorOf(ctx),
      target: target(updated),
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      metadata: previous
        ? { previousDefaultId: previous.id, previousDefaultName: previous.name }
        : null,
    })
    return templateRow(tx, ctx.organizationId, updated)
  })
}

async function namesOf(tx: DbOrTx, ctx: Pick<ServiceContext, 'organizationId'>, ids: string[]) {
  if (ids.length === 0) return []
  const rows = await tx
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, ctx.organizationId), inArray(projects.id, ids)))
  return rows.map((r) => r.name).sort((a, b) => a.localeCompare(b))
}

/** Hides it from new sales; subscriptions that used it keep it. Idempotent (Undo is restore). */
export async function retirePlanTemplate(
  ctx: ServiceContext,
  id: string,
): Promise<PlanTemplateRow> {
  return ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    const row = await loadTemplate(tx, ctx.organizationId, id)
    if (row.retiredAt) return templateRow(tx, ctx.organizationId, row)
    if (row.isDefault) throw pickAnotherDefault(row.name)
    const [updated] = await tx
      .update(paymentPlanTemplates)
      .set({
        retiredAt: new Date(),
        retiredByUserId: ctx.user.id,
        version: sql`${paymentPlanTemplates.version} + 1`,
      })
      .where(eq(paymentPlanTemplates.id, row.id))
      .returning()
    if (!updated) throw new Error('Template retire returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.retired',
      actor: actorOf(ctx),
      target: target(updated),
    })
    return templateRow(tx, ctx.organizationId, updated)
  })
}

/** Brings a retired template back for new sales. Idempotent. */
export async function restorePlanTemplate(
  ctx: ServiceContext,
  id: string,
): Promise<PlanTemplateRow> {
  return ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    const row = await loadTemplate(tx, ctx.organizationId, id)
    if (!row.retiredAt) return templateRow(tx, ctx.organizationId, row)
    if ((await liveCount(tx, ctx.organizationId)) >= MAX_LIVE_TEMPLATES) throw tooMany()
    await assertNameFree(tx, ctx.organizationId, row.name, row.id)
    const [updated] = await tx
      .update(paymentPlanTemplates)
      .set({
        retiredAt: null,
        retiredByUserId: null,
        version: sql`${paymentPlanTemplates.version} + 1`,
      })
      .where(eq(paymentPlanTemplates.id, row.id))
      .returning()
    if (!updated) throw new Error('Template restore returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.restored',
      actor: actorOf(ctx),
      target: target(updated),
    })
    return templateRow(tx, ctx.organizationId, updated)
  })
}

function inUse(name: string, n: number) {
  const used = n > 0 ? `${n} ${n === 1 ? 'subscription' : 'subscriptions'}` : 'a subscription'
  return conflict('template_in_use', `${name} is used by ${used}. Retire it instead.`)
}

/** Deletes a template no subscription used. The default can't go; a used one is retired instead. */
export async function removePlanTemplate(ctx: ServiceContext, id: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    const row = await loadTemplate(tx, ctx.organizationId, id)
    if (row.isDefault && !row.retiredAt) throw pickAnotherDefault(row.name)
    const used = (await inUseCounts(tx, ctx.organizationId, [row.id])).get(row.id) ?? 0
    if (used > 0) throw inUse(row.name, used)
    const projectIds = row.allProjects
      ? null
      : await chosenProjectIds(tx, ctx.organizationId, row.id)
    try {
      // Its project rows go with it (cascade); a subscription's restricting key refuses it.
      await tx.delete(paymentPlanTemplates).where(eq(paymentPlanTemplates.id, row.id))
    } catch (error) {
      if (isForeignKeyViolation(error)) throw inUse(row.name, 0)
      throw error
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.deleted',
      actor: actorOf(ctx),
      target: target(row),
      before: auditFields(row, projectIds === null ? 'all' : await namesOf(tx, ctx, projectIds)),
    })
  })
}

/** Makes a live template the one the plan step selects, taking it from the previous default. */
export async function setDefaultPlanTemplate(
  ctx: ServiceContext,
  id: string,
): Promise<PlanTemplateRow> {
  return ctx.db.transaction(async (tx) => {
    await lockTemplates(tx, ctx.organizationId)
    const row = await loadTemplate(tx, ctx.organizationId, id)
    if (row.retiredAt) throw conflict('template_retired', `Restore ${row.name} first.`)
    if (row.isDefault) return templateRow(tx, ctx.organizationId, row)
    const previous = await liveDefault(tx, ctx.organizationId)
    if (previous) await clearDefault(tx, previous)
    const [updated] = await tx
      .update(paymentPlanTemplates)
      .set({ isDefault: true, version: sql`${paymentPlanTemplates.version} + 1` })
      .where(eq(paymentPlanTemplates.id, row.id))
      .returning()
    if (!updated) throw new Error('Template default returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.plan_template.default_set',
      actor: actorOf(ctx),
      target: target(updated),
      metadata: {
        previousDefaultId: previous?.id ?? null,
        previousDefaultName: previous?.name ?? null,
      },
    })
    return templateRow(tx, ctx.organizationId, updated)
  })
}

/**
 * The four starter plans (spec, question 3), for an organization that has no template yet: at
 * sign-up (beside the default approval rules) and in the seed. Idempotent; made by System. The
 * same values as migration 0053's insert for organizations that existed before it.
 */
export async function ensureStarterTemplates(tx: DbOrTx, organizationId: string): Promise<number> {
  await lockTemplates(tx, organizationId)
  const [any] = await tx
    .select({ id: paymentPlanTemplates.id })
    .from(paymentPlanTemplates)
    .where(eq(paymentPlanTemplates.organizationId, organizationId))
    .limit(1)
  if (any) return 0
  await tx.insert(paymentPlanTemplates).values(
    STARTER_TEMPLATES.map((s) => ({
      organizationId,
      name: s.name,
      depositMinPercent: s.depositMinPercent,
      maxMonths: s.maxMonths,
      priceChangePercent: '0.00',
      allProjects: true,
      isDefault: s.isDefault,
      createdByUserId: null,
    })),
  )
  return STARTER_TEMPLATES.length
}
