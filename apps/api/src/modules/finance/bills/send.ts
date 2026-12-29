import {
  BILL_STALE_MESSAGE,
  type Bill,
  billBooksNotStartedMessage,
  billVendorArchivedMessage,
  INVOICE_MISSING_MESSAGE,
  type sendBillInput,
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
import { billApprovalPlugin } from './approvals'
import { BILL_TARGET } from './approvals-keys'
import { vatOnCostsOf } from './approve'
import { notADraft } from './draft'
import { readBill } from './read'
import { vendorTaxSummaryOf } from './vendor-tax'

// Send for approval (Finance slice 8 plan §5 "Send", rule 9 and 11), in one transaction: the
// company's posting lock (shared), the bill FOR UPDATE, a draft at the version the person saw,
// its invoice attached, its bill date still open, its vendor live. Then `requestOrRun`: with no
// rule, or nobody else to approve, the engine refuses before anything is saved (money never runs
// on one person's word, decision 0026), so the bill stays a draft. Otherwise the request holds
// the bill's next version and the bill waits on it. The approvers' emails go after commit.

type Input = z.output<typeof sendBillInput>

export type BillSent = { bill: Bill; notice: string; emails: EmailMessage[] }

async function entityOf(tx: DbOrTx, organizationId: string, id: string) {
  const [row] = await tx
    .select({ entityId: vendorBills.entityId })
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, id)))
  return row?.entityId ?? null
}

/**
 * `bills.send`. NOT_FOUND outside the organization or the caller's companies. CONFLICT `stale`,
 * `books_not_started`,
 * `bill_not_draft`, `bill_void`, `invoice_missing`, `books_locked`, `books_before_start`,
 * `vendor_archived`, and the engine's `no_rule`, `no_approver`, `approval_pending`; BAD_REQUEST
 * `reason_required` (the engine's Why?).
 */
export async function sendBill(ctx: ServiceContext, input: Input): Promise<BillSent> {
  const org = ctx.organizationId
  const entityId = await entityOf(ctx.db, org, input.id)
  if (!entityId) throw notFound()
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, entityId)
    await holdBooks(tx, org, company.id)
    const [bill] = await tx
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
      .for('update')
    if (!bill) throw notFound()
    if (bill.status !== 'draft') throw notADraft(bill)
    if (bill.version !== input.version) throw conflict('stale', BILL_STALE_MESSAGE)
    if (!bill.invoiceFileId) {
      throw conflict('invoice_missing', INVOICE_MISSING_MESSAGE, { field: 'invoiceFile' })
    }
    const books = await readBooks(tx, org, company.id)
    const closed = closedFor(books, bill.billDate)
    if (books && closed) throw booksClosedError(books, closed, bill.billDate)
    const vendor = await vendorTaxSummaryOf(tx, org, bill.vendorId)
    if (!vendor) throw notFound()
    if (vendor.archived) throw conflict('vendor_archived', billVendorArchivedMessage(vendor.name))
    const vatOnCosts = await vatOnCostsOf(tx, org, company.id)
    if (!books?.startedAt || !vatOnCosts) {
      throw conflict('books_not_started', billBooksNotStartedMessage(company.name))
    }
    const outcome = await requestOrRun(tx, ctx, billApprovalPlugin, {
      payload: { billId: bill.id, version: bill.version + 1, vatOnCosts },
      reason: input.reason ?? null,
    })
    // `finance.bill.approve` refuses with no rule and with nobody else to approve, so a bill is
    // never approved on its sender's word: the engine either refused above or made a request.
    if (outcome.ran) throw new Error('a bill was approved without a request')
    await tx
      .update(vendorBills)
      .set({
        status: 'waiting',
        approvalRequestId: outcome.requestId,
        version: sql`${vendorBills.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, bill.id)))
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill.requested',
      actor: actorOf(ctx),
      target: { type: BILL_TARGET, id: bill.id, label: bill.number },
      metadata: {
        entityId: company.id,
        vendorId: bill.vendorId,
        approvalRequestId: outcome.requestId,
        billDate: bill.billDate,
        total: bill.total,
      },
    })
    return {
      bill: await readBill(tx, ctx, bill.id),
      notice: outcome.notice,
      emails: outcome.emails,
    }
  })
}
