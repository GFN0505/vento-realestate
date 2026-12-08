import { ORPCError } from '@orpc/server'
import {
  contractPrice,
  createSubscriptionInput,
  DISCOUNT_REASON_LABELS,
  discountAmount,
  discountPercentOf,
  isoDate,
  moneyText,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { StaleError } from '@/approvals/errors'
import type { Applies, ApprovalPlugin, ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { contacts, paymentPlanTemplates, projects, reservations, units } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject } from '@/modules/projects/project-access'
import { deliverLetter } from './letter-delivery'
import { listPriceColumns } from './price-sql'
import { freeUnitIfUnheld } from './settle'
import { RESERVATION_TARGET, SYSTEM_ACTOR } from './subscription-access'
import {
  type CoreResult,
  createSubscriptionCore,
  nowAt,
  unitProjectId,
} from './subscription-create'

// "Give a discount above the limit" (sales.discount.approve, slice 3 plan §6): Owner by default,
// any amount. While it waits the unit is held for the buyer (an approval hold). On the last
// approval, execute re-runs the one writer with the stored input, which checks everything again
// (current list and price, hold, land, project and company, plan template, digest); any refusal
// expires the request with its words. A rejection, expiry or cancel releases the hold.

export const UNIT_SUBJECT = 'unit'

export const discountPayload = z.object({
  input: createSubscriptionInput,
  /** The day the person saw the schedule (Lagos): its digest is checked against that day. */
  requestedOn: isoDate,
})
export type DiscountPayload = z.output<typeof discountPayload>

export type DiscountResult = ExecuteResult & { core: CoreResult }

async function facts(tx: DbOrTx, organizationId: string, p: DiscountPayload) {
  const [row] = await tx
    .select({
      unitNumber: units.number,
      buyerName: contacts.name,
      planName: paymentPlanTemplates.name,
      planChangePercent: paymentPlanTemplates.priceChangePercent,
      ...listPriceColumns(p.requestedOn),
    })
    .from(units)
    .innerJoin(
      contacts,
      and(eq(contacts.organizationId, units.organizationId), eq(contacts.id, p.input.contactId)),
    )
    .innerJoin(
      paymentPlanTemplates,
      and(
        eq(paymentPlanTemplates.organizationId, units.organizationId),
        eq(paymentPlanTemplates.id, p.input.plan.templateId),
      ),
    )
    .where(and(eq(units.organizationId, organizationId), eq(units.id, p.input.unitId)))
  if (!row) throw new StaleError('The unit, buyer or plan is gone')
  return row
}

export const discountApprovePlugin: ApprovalPlugin<DiscountPayload, DiscountResult> = {
  key: 'sales.discount.approve',
  permission: { module: 'sales', action: 'create' },
  payload: discountPayload,
  subject: (p) => ({ type: UNIT_SUBJECT, id: p.input.unitId }),
  async describe(tx, ctx, p) {
    const project = await loadProject(tx, ctx, await unitProjectId(tx, ctx, p.input.unitId))
    const f = await facts(tx, ctx.organizationId, p)
    // The flow's own list price: execute refuses if the current one differs.
    const list = p.input.listPrice
    const discount = discountAmount(list, p.input.discount)
    const lines = contractPrice({
      listPrice: list,
      discountAmount: discount,
      planChangePercent: f.planChangePercent,
    })
    const percent = discountPercentOf(list, discount)
    const reason = p.input.discount ? DISCOUNT_REASON_LABELS[p.input.discount.reason] : null
    const ngn = (v: string) => moneyText(v, 'NGN')
    return {
      entityId: project.entityId,
      projectId: project.id,
      summary: {
        title: `Discount ${percent}% · Unit ${f.unitNumber}`,
        recordLabel: `${project.name} ${f.unitNumber}`,
        recordLink: `/sales/units?project=${project.id}&unit=${p.input.unitId}`,
        amount: { value: discount, currency: 'NGN', ngnValue: discount },
        actionLabel: `Approve ${ngn(discount)} discount`,
        changes: [
          { field: 'Buyer', before: null, after: f.buyerName },
          { field: 'Unit', before: null, after: `${f.unitNumber} · ${project.name}` },
          { field: 'Company', before: null, after: project.entityName },
          { field: 'List price', before: null, after: ngn(list) },
          { field: 'Discount', before: null, after: `${ngn(discount)} (${percent}%)` },
          ...(reason ? [{ field: 'Why', before: null, after: reason }] : []),
          {
            field: 'Plan',
            before: null,
            after: `${f.planName} · ${ngn(lines.planChangeAmount)}`,
          },
          { field: 'Contract price', before: null, after: ngn(lines.contractPriceNgn) },
        ],
        note: p.input.discount?.note ?? null,
      },
    }
  },
  // The engine keeps the maker out itself ("You asked for this, so someone else approves it").
  excluded: async () => [],
  async execute(tx, ctx, p, meta) {
    const at = nowAt()
    let core: CoreResult
    try {
      core = await createSubscriptionCore(tx, ctx, p.input, meta, {
        ...at,
        digestOn: p.requestedOn,
      })
    } catch (error) {
      // Any refusal (prices changed, hold gone, land blocked, plan retired, digest) expires the
      // request with the refusal's own words.
      if (error instanceof ORPCError && error.status < 500) {
        throw new StaleError(error.message, { note: error.message })
      }
      throw error
    }
    return {
      core,
      notice: 'Subscription created.',
      emails: [],
      afterCommit: async (deps) => {
        await deliverLetter(
          { db: deps.db, organizationId: ctx.organizationId, user: ctx.user, storage: ctx.storage },
          deps.mailer,
          core,
        )
      },
    }
  },
  async appliesTo(tx, ctx, subject): Promise<Applies> {
    if (subject.type !== UNIT_SUBJECT) return { applies: false, entityId: null }
    const project = await loadProject(tx, ctx, await unitProjectId(tx, ctx, subject.id))
    return { applies: true, entityId: project.entityId, projectId: project.id }
  },
  async released(tx, organizationId, _p, ended) {
    const [ref] = await tx
      .select({
        id: reservations.id,
        projectId: reservations.projectId,
        unitId: reservations.unitId,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.organizationId, organizationId),
          eq(reservations.approvalRequestId, ended.requestId),
          eq(reservations.status, 'active'),
        ),
      )
    if (!ref) return
    // Lock order: project → unit → reservation.
    const [project] = await tx
      .select({ id: projects.id, entityId: projects.entityId })
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.id, ref.projectId)))
      .for('update')
    const [unit] = await tx
      .select({ number: units.number })
      .from(units)
      .where(and(eq(units.organizationId, organizationId), eq(units.id, ref.unitId)))
      .for('update')
    const released = await tx
      .update(reservations)
      .set({
        status: 'released',
        releasedReason: 'discount_not_approved',
        endedAt: ended.at,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(reservations.organizationId, organizationId),
          eq(reservations.id, ref.id),
          eq(reservations.status, 'active'),
        ),
      )
      .returning({ id: reservations.id })
    if (released.length === 0) return
    await freeUnitIfUnheld(tx, organizationId, ref.unitId)
    await recordAudit(tx, {
      organizationId,
      action: 'sales.reservation.released',
      actor: SYSTEM_ACTOR,
      target: { type: RESERVATION_TARGET, id: ref.id, label: `Unit ${unit?.number ?? ''}` },
      metadata: {
        projectId: ref.projectId,
        entityId: project?.entityId ?? null,
        unitId: ref.unitId,
        reason: 'discount_not_approved',
        approvalRequestId: ended.requestId,
      },
    })
  },
}
