import type { clearHeldCashInput, heldCashRow } from '@vento/shared'
import { lagosTodayIso, receiptRef, subscriptionRef } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, receipts, subscriptions, units } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockForMoney, onMoneyChanged, otherClearerExists } from '@/modules/sales/seam'
import { moneyScope, RECEIPT_TARGET } from './receipt-access'
import { clearRefusal } from './receipts-read'

// Held cash (payments plan §2, §6; spec *Large cash*): Compliance clears it, from its own
// procedures because the Land & legal role has no Finance access. Clearing is the checker for
// recording: not the recorder, not the sale's agent, unless nobody else could (then it's allowed
// and marked "No one else could clear", as KYC). Clearing issues and emails the receipt after
// commit (the router). The money already counted while it was held, so nothing else moves.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

type HeldRow = z.infer<typeof heldCashRow>

const columns = {
  id: receipts.id,
  number: receipts.number,
  status: receipts.status,
  receivedOn: receipts.receivedOn,
  subscriptionId: receipts.subscriptionId,
  subscriptionNo: subscriptions.number,
  agentUserId: subscriptions.salesAgentUserId,
  entityId: receipts.entityId,
  buyerName: contacts.name,
  unitNumber: units.number,
  projectName: projects.name,
  entityName: entities.name,
  amount: receipts.amount,
  currency: receipts.currency,
  amountNgn: receipts.amountNgn,
  recordedByUserId: receipts.recordedByUserId,
  holdReason: receipts.holdReason,
  recordedByName: sql<string>`(select u.name from users u where u.id = ${receipts.recordedByUserId})`,
}

function query(db: DbOrTx) {
  return db
    .select(columns)
    .from(receipts)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, receipts.organizationId),
        eq(contacts.id, receipts.contactId),
      ),
    )
    .innerJoin(
      units,
      and(eq(units.organizationId, receipts.organizationId), eq(units.id, subscriptions.unitId)),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, receipts.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, receipts.organizationId), eq(entities.id, receipts.entityId)),
    )
}

type Selected = Awaited<ReturnType<ReturnType<typeof query>['where']>>[number]

function toRow(ctx: Ctx, r: Selected): HeldRow {
  return {
    id: r.id,
    number: receiptRef(r.number ?? 0),
    receivedOn: r.receivedOn,
    subscriptionNumber: subscriptionRef(r.subscriptionNo),
    buyerName: r.buyerName,
    unitNumber: r.unitNumber,
    projectName: r.projectName,
    entityName: r.entityName,
    amount: r.amount,
    currency: r.currency as HeldRow['currency'],
    amountNgn: r.amountNgn,
    recordedByName: r.recordedByName,
    reason: r.holdReason ?? 'cash_limit',
    refusal: r.status === 'held' ? clearRefusal(ctx, r) : null,
  }
}

/** Held receipts in the viewer's companies and projects, oldest first. */
export async function listHeldCash(ctx: Ctx): Promise<{ items: HeldRow[] }> {
  const rows = await query(ctx.db)
    .where(and(moneyScope(ctx), eq(receipts.status, 'held')))
    .orderBy(asc(receipts.receivedOn), asc(receipts.number))
    .limit(200)
  return { items: rows.map((r) => toRow(ctx, r)) }
}

async function scoped(db: DbOrTx, ctx: Ctx, id: string, heldOnly: boolean) {
  const [row] = await query(db).where(
    and(
      moneyScope(ctx),
      eq(receipts.id, id),
      // Compliance sees a receipt here only while it's held, or once it was (cleared or reversed).
      heldOnly ? eq(receipts.status, 'held') : sql`${receipts.heldAt} is not null`,
    ),
  )
  if (!row) throw notFound()
  return row
}

export async function getHeldCash(ctx: Ctx, id: string): Promise<HeldRow> {
  return toRow(ctx, await scoped(ctx.db, ctx, id, false))
}

export type ClearCore = { receipt: HeldRow; noOtherClearer: boolean; receiptId: string }

/**
 * Clears a held receipt (compliance.edit). Locks the subscription first (decision 0042), then the
 * receipt. FORBIDDEN `clearer_is_recorder` / `clearer_is_agent` while someone else could clear;
 * CONFLICT `not_held` when it was cleared or reversed meanwhile.
 */
export async function clearHeldCash(
  ctx: Ctx,
  input: z.output<typeof clearHeldCashInput>,
  today: string = lagosTodayIso(),
): Promise<ClearCore> {
  return ctx.db.transaction(async (tx) => {
    const seen = await scoped(tx, ctx, input.id, false)
    const seam = { organizationId: ctx.organizationId, actor: actorOf(ctx) }
    await lockForMoney(tx, seam, [seen.subscriptionId])
    const [now] = await tx
      .select({ status: receipts.status })
      .from(receipts)
      .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, input.id)))
      .for('update')
    if (now?.status !== 'held') {
      throw conflict(
        'not_held',
        `${receiptRef(seen.number ?? 0)} isn't held any more. Reload to see it.`,
      )
    }
    const refusal = clearRefusal(ctx, seen)
    let noOtherClearer = false
    if (refusal) {
      const other = await otherClearerExists(tx, ctx, {
        excludeUserIds: [seen.recordedByUserId, seen.agentUserId].filter(
          (u): u is string => u !== null,
        ),
        entityId: seen.entityId,
      })
      if (other) {
        throw forbidden(
          seen.recordedByUserId === ctx.user.id ? 'clearer_is_recorder' : 'clearer_is_agent',
          refusal,
        )
      }
      noOtherClearer = true
    }
    await tx
      .update(receipts)
      .set({
        status: 'recorded',
        clearedAt: sql`now()`,
        clearedByUserId: ctx.user.id,
        clearNote: input.note,
        noOtherClearer,
        updatedAt: sql`now()`,
      })
      .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, input.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.receipt.cleared',
      actor: actorOf(ctx),
      target: { type: RECEIPT_TARGET, id: input.id, label: receiptRef(seen.number ?? 0) },
      metadata: {
        subscriptionId: seen.subscriptionId,
        entityId: seen.entityId,
        noOtherClearer,
      },
    })
    // Spec: every clearing tells Sales (the money already counted, so nothing moves today).
    await onMoneyChanged(tx, seam, [seen.subscriptionId], today)
    const after = await scoped(tx, ctx, input.id, false)
    return { receipt: toRow(ctx, after), noOtherClearer, receiptId: input.id }
  })
}
