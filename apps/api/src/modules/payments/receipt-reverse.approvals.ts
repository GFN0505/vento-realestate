import {
  lagosTodayIso,
  moneyText,
  REVERSAL_REASON_LABELS,
  REVERSAL_REASONS,
  receiptRef,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { StaleError } from '@/approvals/errors'
import { type ApprovalPlugin, approvalMetadata, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import {
  contacts,
  entities,
  projects,
  receiptReversals,
  receipts,
  subscriptions,
  units,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdForReversal, requeueReversed } from '@/modules/finance/paystack/seam'
import { holdLineForReversal, reopenReversedLine } from '@/modules/finance/statements/seam'
import { holdBooks } from '@/modules/ledger/seam'
import {
  holdNoticeForReversal,
  reopenReversedNotice,
} from '@/modules/payments/transfer-notices/reversal'
import { endingOf, lockForMoney, onMoneyChanged } from '@/modules/sales/seam'
import { notMovedSql } from './allocations-sql'
import { booksOpenOrStale, closedOr, ledgerPost } from './ledger-seam'
import { moneyScope, RECEIPT_TARGET } from './receipt-access'

// "Reverse a receipt" (finance.receipt.reverse, payments plan §6, spec *Reversal*): never on one
// person's word (whenNoRule and whenNoApprover both refuse), Finance by default, and never the
// person who recorded it. On the last approval, in the approving transaction as the maker:
// the subscription is locked first (decision 0042), the receipt re-checked, the reversal row
// written with the status move, the ledger seam called and Sales told. Nothing is deleted; the
// allocations simply stop counting. The buyer isn't emailed.
// Finance slice 13 (decision 0093; owner, 31 Dec 2026): a receipt that came through Paystack
// (Paystack's own, or matched from Unmatched money in), reversed for the wrong sale, the wrong
// amount or another reason, puts its money back in the queue in the same transaction: the
// matched row opens again, or a new row is queued, and the reversal posts into suspense, never
// out of Paystack clearing. Recalled by the bank, recorded twice and AML review reverse out of
// Paystack clearing and stay out of the queue. Its Paystack transaction and queue row are locked
// right after the receipt, before anything posts (finance/paystack requeue.ts).

export const reversePayload = z.object({
  receiptId: z.uuid(),
  reason: z.enum(REVERSAL_REASONS),
  note: z.string().min(3).max(500),
})
export type ReversePayload = z.output<typeof reversePayload>

const EXCLUDED_REASON = 'You recorded this receipt, so someone else approves its reversal.'

async function facts(
  tx: DbOrTx,
  organizationId: string,
  scope: ReturnType<typeof moneyScope> | null,
  id: string,
) {
  const [r] = await tx
    .select({
      id: receipts.id,
      number: receipts.number,
      status: receipts.status,
      amount: receipts.amount,
      currency: receipts.currency,
      amountNgn: receipts.amountNgn,
      recordedByUserId: receipts.recordedByUserId,
      subscriptionId: receipts.subscriptionId,
      subscriptionNo: subscriptions.number,
      entityId: receipts.entityId,
      projectId: subscriptions.projectId,
      entityName: entities.name,
      buyerName: contacts.name,
      unitNumber: units.number,
      projectName: projects.name,
      paid: sql<string>`coalesce((select string_agg(sr.label, ', ' order by sr.due_on, sr.position)
        from receipt_allocations a join schedule_rows sr
          on sr.organization_id = a.organization_id and sr.id = a.schedule_row_id
        where a.organization_id = ${receipts.organizationId} and a.receipt_id = ${receipts.id}
          and ${notMovedSql(sql`a`)}), '')`,
    })
    .from(receipts)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, receipts.organizationId), eq(entities.id, receipts.entityId)),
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
    .where(
      and(eq(receipts.organizationId, organizationId), eq(receipts.id, id), scope ?? undefined),
    )
  return r ?? null
}

export type ReverseResult = ExecuteResult & { receiptId: string }

/** The reversal row; 0091's open-date guard refusing it expires the request in the same words. */
async function insertReversal(tx: DbOrTx, values: typeof receiptReversals.$inferInsert) {
  try {
    const [made] = await tx
      .insert(receiptReversals)
      .values(values)
      .returning({ id: receiptReversals.id })
    return made
  } catch (error) {
    throw closedOr(error, true)
  }
}

export const receiptReversePlugin: ApprovalPlugin<ReversePayload, ReverseResult> = {
  key: 'finance.receipt.reverse',
  permission: { module: 'finance', action: 'edit' },
  payload: reversePayload,
  subject: (p) => ({ type: RECEIPT_TARGET, id: p.receiptId }),
  async describe(tx, ctx, p) {
    const r = await facts(tx, ctx.organizationId, moneyScope(ctx), p.receiptId)
    if (!r) throw notFound()
    const number = receiptRef(r.number ?? 0)
    const ngn = moneyText(r.amountNgn, 'NGN')
    const both = r.currency === 'NGN' ? ngn : `${moneyText(r.amount, r.currency as 'GBP')} (${ngn})`
    return {
      entityId: r.entityId,
      projectId: r.projectId,
      summary: {
        title: `Reverse ${number} · Unit ${r.unitNumber}`,
        recordLabel: number,
        recordLink: `/finance/receipts/${r.id}`,
        amount: { value: r.amountNgn, currency: 'NGN', ngnValue: r.amountNgn },
        actionLabel: `Approve reversal of ${ngn}`,
        changes: [
          { field: 'Receipt', before: null, after: number },
          { field: 'Buyer', before: null, after: r.buyerName },
          {
            field: 'Unit',
            before: null,
            after: `${r.unitNumber} · ${r.projectName} · ${subscriptionRef(r.subscriptionNo)}`,
          },
          { field: 'Company', before: null, after: r.entityName },
          { field: 'Amount', before: null, after: both },
          { field: 'Paid', before: r.paid || null, after: null },
          { field: 'Reason', before: null, after: REVERSAL_REASON_LABELS[p.reason] },
        ],
        note: p.note,
      },
    }
  },
  async excluded(tx, ctx, p) {
    const r = await facts(tx, ctx.organizationId, null, p.receiptId)
    // Paystack's receipts have no recorder to exclude (decision 0089); the asker still can't approve.
    return r?.recordedByUserId ? [{ userId: r.recordedByUserId, reason: EXCLUDED_REASON }] : []
  },
  async execute(tx, ctx, p, meta) {
    const seen = await facts(tx, ctx.organizationId, null, p.receiptId)
    if (!seen) throw new StaleError('The receipt is gone')
    const seam = {
      organizationId: ctx.organizationId,
      actor: { userId: ctx.user.id, name: ctx.user.name },
    }
    // The company's posting lock and the project first (plan §10 Lock rules).
    await holdBooks(tx, ctx.organizationId, seen.entityId, seen.projectId)
    // Lock order (decision 0042): the subscription before the receipt.
    await lockForMoney(tx, seam, [seen.subscriptionId])
    const [now] = await tx
      .select({ status: receipts.status })
      .from(receipts)
      .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, p.receiptId)))
      .for('update')
    // Its Paystack transaction and queue row next, before anything posts (requeue.ts).
    await holdForReversal(tx, ctx.organizationId, p.receiptId)
    // Finance slice 14: its statement line next, still before anything posts.
    await holdLineForReversal(tx, ctx.organizationId, p.receiptId)
    // Three ways to get paid B3a: then the transfer notice it answered (decision 0097).
    await holdNoticeForReversal(tx, ctx.organizationId, p.receiptId)
    const number = receiptRef(seen.number ?? 0)
    if (!now || now.status === 'reversed') {
      throw new StaleError('Already reversed', { note: `${number} was already reversed.` })
    }
    // Sales slice 7: the sale ended while the request waited; its refund counted this receipt.
    if (await endingOf(tx, seam, seen.subscriptionId)) {
      throw new StaleError('The sale has ended', {
        note: `${subscriptionRef(seen.subscriptionNo)} has ended, so ${number} can't be reversed.`,
      })
    }
    if (!meta.approvalRequestId) throw new Error('A reversal always runs through a request')
    // Dated the Lagos day it is written; a closed day expires the request in the books' words.
    await booksOpenOrStale(
      tx,
      { organizationId: ctx.organizationId, entityId: seen.entityId, on: lagosTodayIso() },
      true,
    )
    const reversal = await insertReversal(tx, {
      organizationId: ctx.organizationId,
      receiptId: p.receiptId,
      reason: p.reason,
      note: p.note,
      requestedByUserId: ctx.user.id,
      approvalRequestId: meta.approvalRequestId,
      approvedBy: meta.approvedBy,
    })
    if (!reversal) throw new Error('reversal insert returned nothing')
    await tx
      .update(receipts)
      .set({ status: 'reversed', reversedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, p.receiptId)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.receipt.reversed',
      actor: { userId: ctx.user.id, name: ctx.user.name },
      target: { type: RECEIPT_TARGET, id: p.receiptId, label: number },
      before: { status: now.status },
      after: { status: 'reversed', reason: REVERSAL_REASON_LABELS[p.reason] },
      metadata: {
        subscriptionId: seen.subscriptionId,
        entityId: seen.entityId,
        projectId: seen.projectId,
        amount: seen.amount,
        currency: seen.currency,
        amountNgn: seen.amountNgn,
        reason: p.reason,
        ...approvalMetadata(meta),
      },
    })
    await ledgerPost(tx, {
      source: 'receipt_reversal',
      id: reversal.id,
      organizationId: ctx.organizationId,
      actor: { userId: ctx.user.id, name: ctx.user.name },
    })
    await requeueReversed(tx, ctx.organizationId, { id: p.receiptId, reason: p.reason }, seam.actor)
    const reversed = { id: p.receiptId, number: seen.number, reason: p.reason }
    await reopenReversedLine(tx, ctx.organizationId, reversed, seam.actor)
    await reopenReversedNotice(tx, ctx.organizationId, reversed, seam.actor)
    // Sales never moves a subscription back; it reads the money and warns.
    await onMoneyChanged(tx, seam, [seen.subscriptionId], lagosTodayIso())
    return { receiptId: p.receiptId, notice: `${number} reversed`, emails: [], afterCommit: null }
  },
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== RECEIPT_TARGET) return { applies: false, entityId: null }
    const r = await facts(tx, ctx.organizationId, moneyScope(ctx), subject.id)
    if (!r) throw notFound()
    return { applies: true, entityId: r.entityId, projectId: r.projectId }
  },
}
