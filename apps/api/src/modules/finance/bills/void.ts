import {
  BILL_STALE_MESSAGE,
  type Bill,
  billAlreadyVoidMessage,
  billPaidMessage,
  billVoidAccountOffMessage,
  billVoidedNotice,
  billVoidPendingMessage,
  type voidBillInput,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { cancelPendingFor, requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, vendorBills } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  type Company,
  closedFor,
  companyInScope,
  holdBooks,
  readBooks,
} from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { BILL_ACTION, BILL_TARGET, BILL_VOID_ACTION } from './approvals-keys'
import { readBill } from './read'
import { billVoidPlugin, entryAccountOff, lagosTodayOf } from './void-approval'

// Void a bill (Finance slice 8 plan §2 rule 13, §5 "Void" and its addendum; decision 0082), with
// a reason, before any payment, in one transaction. Lock order: the organization (as the engine's
// decide), the bill's pending requests if any, approval and void (as the maker's own cancel takes
// them before the bill), the company's posting lock (shared), then the bill FOR UPDATE.
//   * A draft is void at once and posts nothing.
//   * A waiting bill's request is cancelled first, which hands the bill back as a draft (approve.ts
//     `releaseBill`); then as a draft.
//   * An approved bill's void is a request (`finance.bill.void`): refused with no rule, with nobody
//     else to approve, while another void waits, or when today is in a locked month (the mirror
//     would post today). Nothing on the bill changes until the last approval (void-approval.ts).
// The number stays used, and what the bill took from deliveries is free again once it is void
// (only non-void bills hold).

type Input = z.output<typeof voidBillInput>

export type BillVoided = { bill: Bill; notice: string; emails: EmailMessage[] }

const VOIDABLE = new Set(['draft', 'waiting', 'approved'])

/** The bill's pending approval and void requests FOR UPDATE; the void request's id if any. */
async function holdRequests(tx: DbOrTx, organizationId: string, billId: string) {
  const rows = await tx
    .select({ id: approvalRequests.id, actionKey: approvalRequests.actionKey })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, organizationId),
        inArray(approvalRequests.actionKey, [BILL_ACTION, BILL_VOID_ACTION]),
        eq(approvalRequests.subjectType, BILL_TARGET),
        eq(approvalRequests.subjectId, billId),
        eq(approvalRequests.status, 'pending'),
      ),
    )
    .orderBy(approvalRequests.id)
    .for('update')
  return rows.find((r) => r.actionKey === BILL_VOID_ACTION)?.id ?? null
}

/**
 * `bills.void`. NOT_FOUND; CONFLICT `stale`, `bill_void`, `bill_paid`, `void_pending`,
 * `books_locked`, and for an approved bill the engine's `no_rule` and `no_approver`.
 */
export async function voidBill(ctx: ServiceContext, input: Input): Promise<BillVoided> {
  const org = ctx.organizationId
  return ctx.db.transaction(async (tx) => {
    const [head] = await tx
      .select({ entityId: vendorBills.entityId })
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
    if (!head) throw notFound()
    const company = await companyInScope(tx, ctx, head.entityId)
    await lockOrganization(tx, org)
    const voidWaiting = await holdRequests(tx, org, input.id)
    await holdBooks(tx, org, company.id)
    const [before] = await tx
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
      .for('update')
    if (!before) throw notFound()
    if (before.status === 'void') throw conflict('bill_void', billAlreadyVoidMessage(before.number))
    if (!VOIDABLE.has(before.status)) throw conflict('bill_paid', billPaidMessage(before.number))
    if (voidWaiting) {
      throw conflict('void_pending', billVoidPendingMessage(before.number), {
        requestId: voidWaiting,
      })
    }
    if (before.version !== input.version) throw conflict('stale', BILL_STALE_MESSAGE)
    if (before.status === 'approved') return askToVoid(tx, ctx, company, before, input)
    if (before.status === 'waiting') {
      await cancelPendingFor(
        tx,
        ctx,
        BILL_ACTION,
        { type: BILL_TARGET, id: before.id },
        `${before.number} was voided: ${input.reason}`,
      )
    }
    await tx
      .update(vendorBills)
      .set({
        status: 'void',
        voidedAt: sql`now()`,
        voidedByUserId: ctx.user.id,
        voidReason: input.reason,
        updatedByUserId: ctx.user.id,
        version: sql`${vendorBills.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, before.id)))
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill.voided',
      actor: actorOf(ctx),
      target: { type: BILL_TARGET, id: before.id, label: before.number },
      metadata: {
        entityId: company.id,
        vendorId: before.vendorId,
        was: before.status,
        reason: input.reason,
        total: before.total,
      },
    })
    return {
      bill: await readBill(tx, ctx, before.id),
      notice: billVoidedNotice(before.number),
      emails: [],
    }
  })
}

/**
 * An approved bill: the void goes for approval. Today (Lagos, database clock) must be open and
 * the entry's accounts usable (the mirror posts on the day it's approved, and both are checked
 * again then). The approvers' emails go after commit.
 */
async function askToVoid(
  tx: DbOrTx,
  ctx: ServiceContext,
  company: Company,
  bill: typeof vendorBills.$inferSelect,
  input: Input,
): Promise<BillVoided> {
  const today = await lagosTodayOf(tx)
  const books = await readBooks(tx, ctx.organizationId, company.id)
  const closed = closedFor(books, today)
  if (books && closed) throw booksClosedError(books, closed, today)
  // The mirror posts to the entry's accounts: one switched off or archived can't take it.
  const off = await entryAccountOff(tx, ctx.organizationId, company.id, bill.id)
  if (off) {
    throw conflict(
      'account_off',
      billVoidAccountOffMessage(bill.number, `${off.code} ${off.name}`, company.name),
    )
  }
  const outcome = await requestOrRun(tx, ctx, billVoidPlugin, {
    payload: { billId: bill.id, version: bill.version, reason: input.reason },
    reason: input.reason,
  })
  // `finance.bill.void` refuses with no rule and with nobody else to approve, so an approved bill
  // is never voided on one person's word: the engine either refused above or made a request.
  if (outcome.ran) throw new Error('an approved bill was voided without a request')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.bill.void_requested',
    actor: actorOf(ctx),
    target: { type: BILL_TARGET, id: bill.id, label: bill.number },
    metadata: {
      entityId: company.id,
      vendorId: bill.vendorId,
      approvalRequestId: outcome.requestId,
      reason: input.reason,
      total: bill.total,
    },
  })
  return {
    bill: await readBill(tx, ctx, bill.id),
    notice: outcome.notice,
    emails: outcome.emails,
  }
}
