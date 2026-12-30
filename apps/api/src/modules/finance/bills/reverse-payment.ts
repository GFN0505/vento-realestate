import {
  BILL_STALE_MESSAGE,
  paymentReversedMessage,
  type ReverseBillPaymentResult,
  reversalAccountOffMessage,
  reversalPendingMessage,
  type reverseBillPaymentInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { vendorBills } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  closedFor,
  companyInScope,
  holdBooks,
  readBooks,
} from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { remittedRefusal } from '../taxes/remitted'
import { BILL_TARGET, PAYMENT_REVERSE_ACTION, PAYMENT_TARGET } from './approvals-keys'
import {
  holdCompanyVendor,
  paymentAccountOff,
  paymentFacts,
  paymentReversalPlugin,
} from './payment-reversal-approval'
import { readBill } from './read'
import { voidWaitingFor } from './seam'
import { lagosTodayOf } from './void-approval'

// Reverse payment (Finance slice 9 plan §5 "Reverse payment", decision 0084): a live payment's
// reversal goes for approval with a reason. Nothing changes while it waits; the last approval
// posts the mirror (payment-reversal-approval.ts). Lock order, as bills.pay: the organization →
// the bill's pending void request and this payment's pending reversal FOR UPDATE → the company's
// posting lock (shared) and the books → the company and vendor (advisory) → the bill FOR UPDATE.
// Refused when the payment is reversed, its WHT is remitted (decision 0085), a reversal waits,
// the bill moved since the page read it, today (Lagos, database clock) is in a locked month, or
// an account on its entry is off: the mirror posts today, to the same accounts, and each is
// checked again on approval.

type Input = z.output<typeof reverseBillPaymentInput>

export type ReversalAsked = ReverseBillPaymentResult & { emails: EmailMessage[] }

/** The payment's pending reversal request FOR UPDATE, if any. */
async function reversalWaitingFor(tx: DbOrTx, organizationId: string, paymentId: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select q.id from approval_requests q
    where q.organization_id = ${organizationId} and q.action_key = ${PAYMENT_REVERSE_ACTION}
      and q.subject_type = ${PAYMENT_TARGET} and q.subject_id = ${paymentId}
      and q.status = 'pending'
    for update`)
  return result.rows[0]?.id ?? null
}

/** `bills.reversePayment`. See the contract for its refusals. */
export async function reversePayment(ctx: ServiceContext, input: Input): Promise<ReversalAsked> {
  const org = ctx.organizationId
  return ctx.db.transaction(async (tx) => {
    const head = await paymentFacts(tx, ctx, input.paymentId)
    if (!head) throw notFound()
    const company = await companyInScope(tx, ctx, head.entityId)
    await lockOrganization(tx, org)
    await voidWaitingFor(tx, org, head.billId)
    const waiting = await reversalWaitingFor(tx, org, head.id)
    await holdBooks(tx, org, head.entityId)
    await holdCompanyVendor(tx, org, head)
    const [bill] = await tx
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, head.billId)))
      .for('update')
    if (!bill) throw notFound()
    const pay = await paymentFacts(tx, ctx, head.id)
    if (!pay) throw notFound()
    if (pay.reversed) {
      throw conflict('payment_reversed', paymentReversedMessage(bill.number, pay.paidOn))
    }
    // Decision 0085: its WHT is remitted and its credit note issued, so it stays as recorded.
    const remitted = await remittedRefusal(tx, org, pay.id)
    if (remitted) throw conflict('wht_remitted', remitted)
    if (waiting) {
      throw conflict('reversal_pending', reversalPendingMessage(bill.number, pay.paidOn), {
        requestId: waiting,
      })
    }
    if (bill.version !== input.billVersion) throw conflict('stale', BILL_STALE_MESSAGE)
    const today = await lagosTodayOf(tx)
    const books = await readBooks(tx, org, company.id)
    const closed = closedFor(books, today)
    if (books && closed) throw booksClosedError(books, closed, today)
    const off = await paymentAccountOff(tx, org, company.id, pay.id)
    if (off) {
      throw conflict(
        'account_off',
        reversalAccountOffMessage(bill.number, `${off.code} ${off.name}`, company.name),
      )
    }
    const outcome = await requestOrRun(tx, ctx, paymentReversalPlugin, {
      payload: { paymentId: pay.id, billVersion: bill.version, reason: input.reason },
      reason: input.reason,
    })
    // The action refuses with no rule and with nobody else to approve, so a payment is never
    // reversed on one person's word: the engine either refused above or made a request.
    if (outcome.ran) throw new Error('a bill payment was reversed without a request')
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill_payment.reversal_requested',
      actor: actorOf(ctx),
      target: { type: BILL_TARGET, id: bill.id, label: bill.number },
      metadata: {
        entityId: company.id,
        vendorId: bill.vendorId,
        paymentId: pay.id,
        approvalRequestId: outcome.requestId,
        reason: input.reason,
        settled: pay.settled,
      },
    })
    return {
      bill: await readBill(tx, ctx, bill.id),
      notice: outcome.notice,
      emails: outcome.emails,
    }
  })
}
