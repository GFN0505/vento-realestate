import {
  buildReschedule,
  type Currency,
  lagosTodayIso,
  RESCHEDULE_WORDS,
  rescheduleRow,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { scheduleReschedules, subscriptions } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { applyRescheduleRows } from '@/modules/payments/seam'
import { onMoneyChanged } from '../seam'
import {
  lockSubscription,
  type SubscriptionRecord,
  scheduleSubOf,
  seamCtxOf,
  subscriptionTarget,
} from '../subscription-access'
import { buyerNotice } from './buyer-notice'
import type { ReschedulePayload } from './payload'
import { type RescheduleState, rescheduleState } from './state'

// The last approval of `sales.schedule.reschedule` (Sales slice 8 plan §5, decisions 0053 and
// 0054), run by the engine as the maker inside the approving transaction. Lock order (0042 as
// amended): organization (NO KEY UPDATE) → request (FOR UPDATE), both taken by `decide`, then the
// subscription (FOR UPDATE) here, then its live rows (FOR NO KEY UPDATE, the seam writer), then
// receipts (KEY SHARE, by the moved allocations' foreign key). Every money path takes the
// subscription first, so none can cross it. Everything is checked again: a request can wait days,
// and any change expires it (StaleError) with a note the inbox and the sale's Activity show.

export type AppliedReschedule = ExecuteResult & { subscriptionId: string; rescheduleId: string }

const W = RESCHEDULE_WORDS.expired

/** Blockers whose own words name a receipt, a reversal or AML review. */
const FINANCE_BLOCKERS: ReadonlySet<string> = new Set(['cash_held', 'reversal_waiting'])

type Move = ReschedulePayload['moves'][number]
const moveKey = (m: Move) => [m.allocationId, m.receiptId, m.amount, m.sourceRowId].join('|')

/** Rows in one canonical form (the schema's own key order), to compare exactly. */
const rowsText = (rows: readonly unknown[]) =>
  JSON.stringify(rows.map((r) => rescheduleRow.parse(r)))

/** Same items in the same order. */
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** Everything that may have moved since the request; refuses with StaleError (expires it). */
async function recheck(
  tx: DbOrTx,
  sub: SubscriptionRecord,
  p: ReschedulePayload,
  meta: ExecuteMeta,
  today: string,
): Promise<RescheduleState> {
  const state = await rescheduleState(tx, sub.organizationId, sub, today, meta.approvalRequestId)
  const { facts } = state
  const moneyMoved = facts.received !== p.money.received || facts.receiptSet !== p.money.receiptSet
  if (sub.status !== 'active') {
    // A receipt that paid it in full also changed what it received: that's the clearer reason.
    throw new StaleError('The sale is not active', {
      note: moneyMoved
        ? W.paymentLanded
        : RESCHEDULE_WORDS.blockers.notActive(subscriptionRef(sub.number)),
    })
  }
  if (facts.revisions.count !== p.fromVersion - 1) {
    throw new StaleError('The schedule was rescheduled meanwhile', { note: W.versionChanged })
  }
  if (moneyMoved) throw new StaleError('Money moved after the request', { note: W.paymentLanded })
  const [first] = state.blockers
  if (first) {
    // The asker saw the detailed words as a CONFLICT; the stored note is read in Activity by
    // every Sales viewer, so receipt- and Finance-level blockers get neutral words (security L1).
    const note = FINANCE_BLOCKERS.has(first.reason) ? W.somethingChanged : first.message
    throw new StaleError(first.reason, { note })
  }
  if (p.inputs.nextDueOn < today) {
    throw new StaleError('The next due date has passed', {
      note: W.startPassed(p.inputs.nextDueOn),
    })
  }
  // The frozen rows must still be what the stored rows give: built as on the day it was asked, so
  // only the rows (not the date window) can make it differ.
  const rebuilt = buildReschedule({
    lines: facts.lines,
    currency: sub.currency as Currency,
    ngnRate: sub.fxRate,
    months: p.inputs.months,
    nextDueOn: p.inputs.nextDueOn,
    today: p.requestedOn,
  })
  if (
    rebuilt.digest !== p.digest ||
    // What gets inserted is the frozen `after`: it must be exactly the rebuilt rows (I3).
    rowsText(rebuilt.rows) !== rowsText(p.after) ||
    !sameList(facts.voidIds, p.voidIds) ||
    !sameList(facts.moves.map(moveKey), p.moves.map(moveKey))
  ) {
    throw new StaleError('The rows changed after the request', { note: W.paymentLanded })
  }
  return state
}

export async function applyReschedule(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ReschedulePayload,
  meta: ExecuteMeta,
  today: string = lagosTodayIso(),
): Promise<AppliedReschedule> {
  // Always a request: the action refuses with no rule and with nobody else to approve.
  if (!meta.approvalRequestId) throw new Error('applyReschedule: runs only on an approval')
  const sub = await lockSubscription(tx, ctx, p.subscriptionId)
  const state = await recheck(tx, sub, p, meta, today)
  // The rows as they stand at approval (plan §5): the same money as the request's (the re-check
  // proved it), with today's statuses; a row's "part" mark is a fact of the row, so it carries.
  const parts = new Set(p.before.filter((l) => l.part).map((l) => l.id))
  const rowsBefore = state.facts.lines.map((l) => ({ ...l, part: parts.has(l.id) }))
  const [record] = await tx
    .insert(scheduleReschedules)
    .values({
      organizationId: ctx.organizationId,
      entityId: sub.entityId,
      subscriptionId: sub.id,
      fromVersion: p.fromVersion,
      toVersion: p.fromVersion + 1,
      months: p.inputs.months,
      nextDueOn: p.inputs.nextDueOn,
      reason: p.inputs.reason,
      note: p.note,
      currency: sub.currency,
      received: p.money.received,
      balance: p.money.balance,
      amountNgn: p.amount.ngnValue,
      fxRate: sub.fxRate,
      replacedMonths: p.replaced.months,
      replacedFirstDueOn: p.replaced.firstDueOn,
      rowsBefore,
      rowsAfter: p.after,
      requestedByUserId: ctx.user.id,
      approvalRequestId: meta.approvalRequestId,
      approvedBy: meta.approvedBy,
    })
    .returning({ id: scheduleReschedules.id })
  if (!record) throw new Error('applyReschedule: the record insert returned nothing')
  const seam = seamCtxOf(ctx)
  const applied = await applyRescheduleRows(tx, seam, scheduleSubOf(sub), {
    rescheduleId: record.id,
    rows: p.after,
    voidIds: p.voidIds,
    moves: p.moves,
  })
  // Sheets open on the old schedule go stale (CONFLICT `stale` on their next send).
  await tx
    .update(subscriptions)
    .set({ version: sql`${subscriptions.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, sub.id)))
  // The seam rule (0042): nothing moves (the balance is the same), but Sales hears of it.
  await onMoneyChanged(tx, seam, [sub.id], today)
  const t = p.totals
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.schedule.rescheduled',
    actor: seam.actor,
    target: subscriptionTarget(sub),
    before: { version: p.fromVersion, regular: t.oldMonthly, endsOn: t.oldEndsOn },
    after: {
      version: p.fromVersion + 1,
      months: t.months,
      regular: t.regular,
      last: t.last,
      firstDueOn: t.firstDueOn,
      endsOn: t.lastDueOn,
    },
    metadata: {
      rescheduleId: record.id,
      months: p.inputs.months,
      firstDueOn: t.firstDueOn,
      reason: p.inputs.reason,
      rowsVoided: applied.voided,
      rowsAdded: applied.added,
      allocationsMoved: applied.moved,
      partRows: t.partRows.length,
      carriedCharges: t.movedCharges.length,
      balanceBefore: p.money.balance,
      balanceAfter: t.balance,
      currency: sub.currency,
      entityId: sub.entityId,
      projectId: sub.projectId,
      ...approvalMetadata(meta),
    },
  })
  return {
    subscriptionId: sub.id,
    rescheduleId: record.id,
    // The approver's toast is the after-commit step's: it says whether the buyer was emailed.
    notice: 'New schedule approved',
    emails: [],
    afterCommit: await buyerNotice(tx, ctx, sub, t, meta.approvalRequestId, today),
  }
}
