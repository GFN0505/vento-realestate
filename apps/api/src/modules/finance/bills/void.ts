import {
  BILL_STALE_MESSAGE,
  type Bill,
  billAlreadyVoidMessage,
  billPaidMessage,
  journalRef,
  type voidBillInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { cancelPendingFor } from '@/approvals/engine'
import { approvalRequests, vendorBills } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { companyInScope, holdBooks, post } from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { BILL_ACTION, BILL_TARGET } from './approvals-keys'
import { readBill } from './read'

// Void a bill (Finance slice 8 plan §2 rule 13, §5 "Void"), with a reason, before any payment, in
// one transaction. Lock order: the organization (as the engine's decide), the bill's pending
// request if any (as the maker's own cancel takes it before the bill), the company's posting lock
// (shared), then the bill FOR UPDATE. A waiting bill's request is cancelled first, which hands the
// bill back as a draft (approve.ts `releaseBill`); a draft or waiting bill then posts nothing. An
// approved bill posts the mirror of its entry on the Lagos day of the void: refused in a locked
// month, which today never is. The number stays used, and what the bill took from deliveries is
// free again (only non-void bills hold).

type Input = z.output<typeof voidBillInput>

const VOIDABLE = new Set(['draft', 'waiting', 'approved'])

/** `bills.void`. NOT_FOUND; CONFLICT `stale`, `bill_void`, `bill_paid`, `books_locked`. */
export async function voidBill(ctx: ServiceContext, input: Input): Promise<Bill> {
  const org = ctx.organizationId
  return ctx.db.transaction(async (tx) => {
    const [head] = await tx
      .select({ entityId: vendorBills.entityId })
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
    if (!head) throw notFound()
    const company = await companyInScope(tx, ctx, head.entityId)
    await lockOrganization(tx, org)
    await tx
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, org),
          eq(approvalRequests.actionKey, BILL_ACTION),
          eq(approvalRequests.subjectType, BILL_TARGET),
          eq(approvalRequests.subjectId, input.id),
          eq(approvalRequests.status, 'pending'),
        ),
      )
      .for('update')
    await holdBooks(tx, org, company.id)
    const lock = () =>
      tx
        .select()
        .from(vendorBills)
        .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
        .for('update')
    const [before] = await lock()
    if (!before) throw notFound()
    if (before.status === 'void') throw conflict('bill_void', billAlreadyVoidMessage(before.number))
    if (!VOIDABLE.has(before.status)) throw conflict('bill_paid', billPaidMessage(before.number))
    if (before.version !== input.version) throw conflict('stale', BILL_STALE_MESSAGE)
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
    const posted =
      before.status === 'approved'
        ? await post(
            tx,
            { organizationId: org, ...actorOf(ctx) },
            { source: 'vendor_bill', id: before.id, event: 'voided' },
          )
        : null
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
        ...(posted?.outcome === 'posted' && {
          entryId: posted.entryId,
          entry: journalRef(posted.number),
        }),
      },
    })
    return readBill(tx, ctx, before.id)
  })
}
