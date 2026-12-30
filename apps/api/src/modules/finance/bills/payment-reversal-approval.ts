import {
  type ApprovalChange,
  Decimal,
  dueDateText,
  journalRef,
  moneyText,
  paymentReversalTitle,
  paymentReversedMessage,
  paymentReversedNotice,
  REVERSAL_RECORDER_EXCLUDED,
  reversalAccountOffMessage,
  reversalChangedMessage,
  reversalScopeMessage,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type MemberContext, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import {
  type ApprovalPlugin,
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  type Released,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { billPaymentReversals, vendorBills } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  closedFor,
  holdBooks,
  post,
  readBooks,
  unusableAccount,
} from '@/modules/ledger/seam'
import { remittedRefusal } from '../taxes/remitted'
import {
  BILL_TARGET,
  PAYMENT_REVERSE_ACTION,
  PAYMENT_TARGET,
  type PaymentReversePayload,
  paymentReversePayload,
} from './approvals-keys'
import { companyStillInScope, endedBy, howItEnded, lastApprover } from './approve'
import { billPaymentsOf } from './payments-read'
import { readBill } from './read'
import { inCompanies, isLive } from './scope'
import { lagosTodayOf } from './void-approval'

// `finance.bill_payment.reverse` (decision 0084, owner 29 Dec; Finance slice 9 plan §5 "Reverse
// payment"): a wrong payment is corrected only by a reversal someone else approves. Neither the
// asker (the engine) nor whoever recorded the payment approves it. The waiting request holds
// nothing: the payment stays live and the bill as it is.
//
// The last approval runs in the approving transaction as the asker. Lock order, as bills.pay and
// the void (0082): the organization and the request (the engine's decide), the company's posting
// lock (shared) and books, the company and vendor (the month's small-payer sum), then the bill FOR
// UPDATE. Re-checked, each a StaleError the asker can act on: the payment still live, the bill at
// the version asked, the company in the asker's scope, today (Lagos, database clock) in an open
// month, and every account the payment's entry names still usable (the mirror posts to them).
// Since slice 10, also that its WHT isn't remitted (decision 0085). Then the reversal row dated the Lagos day of
// the approval, the bill back to part paid or approved, the mirror of the payment's entry, and
// the audit as the last approver with the asker beside.

const stale = (note: string) => new StaleError(note, { note })
const naira = (v: string) => moneyText(v, 'NGN')

export type PaymentFacts = {
  id: string
  billId: string
  entityId: string
  vendorId: string
  paidOn: string
  settled: string
  wht: string
  bank: string
  recordedByUserId: string
  reversed: boolean
}

type Scope = { organizationId: string; member: Pick<MemberContext, 'entityIds' | 'projectIds'> }

/** No company limit: execute, released and excluded read the payment in the organization. */
const inOrganization = (organizationId: string): Scope => ({
  organizationId,
  member: { entityIds: null, projectIds: null },
})

/** The payment in the viewer's companies (null outside them), and whether it's reversed. */
export async function paymentFacts(
  tx: DbOrTx,
  ctx: Scope,
  paymentId: string,
): Promise<PaymentFacts | null> {
  const result = await tx.execute<{
    id: string
    bill_id: string
    entity_id: string
    vendor_id: string
    paid_on: string
    settled: string
    wht: string
    bank: string
    recorded_by_user_id: string
    live: boolean
  }>(sql`
    select p.id, p.bill_id, p.entity_id, p.vendor_id, p.paid_on::text, p.settled::text,
      p.wht_amount::text as wht, p.bank_amount::text as bank, p.recorded_by_user_id,
      ${isLive('p.id')} as live
    from bill_payments p
    where p.organization_id = ${ctx.organizationId} and p.id = ${paymentId}
      and ${inCompanies(ctx.member, sql`p.entity_id`)}`)
  const r = result.rows[0]
  if (!r) return null
  return {
    id: r.id,
    billId: r.bill_id,
    entityId: r.entity_id,
    vendorId: r.vendor_id,
    paidOn: r.paid_on,
    settled: r.settled,
    wht: r.wht,
    bank: r.bank,
    recordedByUserId: r.recorded_by_user_id,
    reversed: !r.live,
  }
}

/** The payment's `paid` entry: its id, number and accounts. */
async function paidEntry(tx: DbOrTx, organizationId: string, paymentId: string) {
  const result = await tx.execute<{ entry_id: string; number: number; accounts: string[] }>(sql`
    select j.id as entry_id, j.number,
      array(select distinct jl.account_id from journal_lines jl
        where jl.organization_id = j.organization_id and jl.entry_id = j.id) as accounts
    from posting_links l
    join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    where l.organization_id = ${organizationId} and l.source_type::text = 'bill_payment'
      and l.source_id = ${paymentId} and l.event::text = 'paid' and l.outcome::text = 'posted'`)
  return result.rows[0] ?? null
}

/** The first account on the payment's entry no longer usable in the company, if any. */
export async function paymentAccountOff(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  paymentId: string,
) {
  const entry = await paidEntry(tx, organizationId, paymentId)
  return unusableAccount(tx, organizationId, entityId, entry?.accounts ?? [])
}

/** Serialises with bills.pay's month small-payer sum for the company and vendor (plan §5). */
export async function holdCompanyVendor(tx: DbOrTx, org: string, p: PaymentFacts) {
  const pair = `bill-pay:${org}:${p.entityId}:${p.vendorId}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${pair}::text, 0))`)
}

export async function describeReversal(tx: DbOrTx, ctx: ServiceContext, p: PaymentReversePayload) {
  const pay = await paymentFacts(tx, ctx, p.paymentId)
  if (!pay) throw notFound()
  const b = await readBill(tx, ctx, pay.billId)
  // Read on its own: the bill's page lists only its first 100 payments.
  const [shown] = await billPaymentsOf(tx, ctx.organizationId, pay.billId, pay.id)
  if (!shown) throw notFound()
  const row = (field: string, after: string): ApprovalChange => ({ field, before: null, after })
  const changes: ApprovalChange[] = [
    row('Company', b.companyName),
    row('Bill', `${b.number} · ${b.vendor.name}`),
    row('Paid on', dueDateText(pay.paidOn)),
    row('From', shown.reference ? `${shown.account} · ref ${shown.reference}` : shown.account),
    row('Settled', naira(pay.settled)),
  ]
  for (const l of shown.whtLines) {
    if (new Decimal(l.amount).isZero() || !l.authority) continue
    changes.push(row(`WHT on line ${l.position}`, `${naira(l.amount)} · ${l.authority.label}`))
  }
  changes.push(row('From the bank', naira(pay.bank)))
  if (shown.entry) {
    changes.push(row('Entry', `${shown.entry.number}, reversed on the day it's approved`))
  }
  changes.push(row(`You owe ${b.vendor.name}`, `${naira(pay.settled)} goes back on`))
  if (!new Decimal(pay.wht).isZero()) {
    const to = [...new Set(shown.whtLines.flatMap((l) => (l.authority ? [l.authority.label] : [])))]
    const whom = to.length === 1 ? `the ${to[0]}` : 'the tax offices'
    changes.push(row('WHT payable', `${naira(pay.wht)} comes off what is owed to ${whom}`))
  }
  return {
    entityId: pay.entityId,
    summary: {
      title: paymentReversalTitle(b.number, b.vendor.name, pay.paidOn),
      recordLabel: b.number,
      recordLink: `/finance/bills/${b.id}`,
      amount: { value: pay.settled, currency: 'NGN' as const, ngnValue: pay.settled },
      changes,
      actionLabel: `Reverse ${naira(pay.settled)} payment`,
    },
  }
}

/** The bill FOR UPDATE, after the books and the company-vendor lock. */
async function lockedBill(tx: DbOrTx, org: string, pay: PaymentFacts) {
  await holdBooks(tx, org, pay.entityId)
  await holdCompanyVendor(tx, org, pay)
  const [bill] = await tx
    .select()
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, pay.billId)))
    .for('update')
  return bill ?? null
}

/** What the bill reads once this payment is reversed: part paid while others stay live. */
async function statusAfter(tx: DbOrTx, org: string, billId: string, paymentId: string) {
  const result = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from bill_payments p
    where p.organization_id = ${org} and p.bill_id = ${billId} and p.id <> ${paymentId}
      and ${isLive('p.id')}`)
  return (result.rows[0]?.n ?? 0) > 0 ? ('part_paid' as const) : ('approved' as const)
}

/** Reverses the payment and posts its mirror. See the steps above. */
export async function executeReversal(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: PaymentReversePayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  // Read in the organization: the asker's companies are checked below, with words. Read again
  // under the bill's lock: a reversal approved at the same moment wrote its row first.
  const pay = await paymentFacts(tx, inOrganization(org), p.paymentId)
  if (!pay) throw new StaleError('The payment is gone')
  const bill = await lockedBill(tx, org, pay)
  if (!bill) throw new StaleError('The bill is gone')
  const again = await paymentFacts(tx, inOrganization(org), pay.id)
  if (again?.reversed) throw stale(paymentReversedMessage(bill.number, pay.paidOn))
  // Decision 0085: a remittance recorded since the ask covers it. Remitting refuses while a
  // reversal waits, so only a raw write gets here; 0115's trigger refuses it as well.
  const remitted = await remittedRefusal(tx, org, pay.id)
  if (remitted) throw stale(remitted)
  if (bill.version !== p.billVersion) throw stale(reversalChangedMessage(bill.number))
  const books = await readBooks(tx, org, pay.entityId)
  const company = books?.companyName ?? 'this company'
  if (!(await companyStillInScope(tx, ctx, pay.entityId))) {
    throw stale(reversalScopeMessage(company))
  }
  // The mirror is dated today in Lagos: a month locked since the ask refuses it in the lock's words.
  const today = await lagosTodayOf(tx)
  const closed = books ? closedFor(books, today) : null
  if (books && closed) throw stale(booksClosedError(books, closed, today).message)
  const off = await paymentAccountOff(tx, org, pay.entityId, pay.id)
  if (off) throw stale(reversalAccountOffMessage(bill.number, `${off.code} ${off.name}`, company))
  const maker = actorOf(ctx)
  // The catalog refuses with no rule and with nobody else to approve, so this runs on approval.
  if (!meta.approvalRequestId) throw new Error('a payment reversal runs only on approval')
  const approver = (await lastApprover(tx, org, meta.approvalRequestId)) ?? maker
  await tx.insert(billPaymentReversals).values({
    organizationId: org,
    entityId: pay.entityId,
    paymentId: pay.id,
    billId: pay.billId,
    reason: p.reason,
    reversedOn: today,
    approvalRequestId: meta.approvalRequestId,
    askedByUserId: maker.userId,
    reversedByUserId: approver.userId,
  })
  const status = await statusAfter(tx, org, bill.id, pay.id)
  await tx
    .update(vendorBills)
    .set({
      status,
      updatedByUserId: approver.userId,
      version: sql`${vendorBills.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, bill.id)))
  const posted = await post(
    tx,
    { organizationId: org, ...maker },
    { source: 'bill_payment', id: pay.id, event: 'reversed' },
  )
  if (posted.outcome !== 'posted') throw stale(reversalChangedMessage(bill.number))
  const mirror = journalRef(posted.number)
  const original = await paidEntry(tx, org, pay.id)
  const reverses = original ? journalRef(Number(original.number)) : 'its entry'
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.bill_payment.reversed',
    actor: approver,
    target: { type: BILL_TARGET, id: bill.id, label: bill.number },
    before: { status: bill.status, version: bill.version },
    after: { status, version: bill.version + 1 },
    metadata: {
      entityId: pay.entityId,
      vendorId: pay.vendorId,
      paymentId: pay.id,
      paidOn: pay.paidOn,
      reversedOn: today,
      reason: p.reason,
      settled: pay.settled,
      wht: pay.wht,
      bank: pay.bank,
      entryId: posted.entryId,
      entry: mirror,
      reverses,
      maker,
      ...approvalMetadata(meta),
    },
  })
  const notice = paymentReversedNotice(bill.number, mirror, reverses)
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}

/** The request ended without reversing: the payment was never touched; the bill's history hears. */
export async function releasedReversal(
  tx: DbOrTx,
  organizationId: string,
  p: PaymentReversePayload,
  ended: Released,
): Promise<void> {
  const pay = await paymentFacts(tx, inOrganization(organizationId), p.paymentId)
  const how = await howItEnded(tx, organizationId, ended.requestId)
  if (!pay || !how) return
  const [bill] = await tx
    .select({ number: vendorBills.number })
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, pay.billId)))
  await recordAudit(tx, {
    organizationId,
    action: 'finance.bill_payment.reversal_ended',
    actor: endedBy(how),
    target: { type: BILL_TARGET, id: pay.billId, label: bill?.number ?? null },
    metadata: {
      entityId: pay.entityId,
      paymentId: pay.id,
      settled: pay.settled,
      approvalRequestId: ended.requestId,
      ended: how.status,
      ...(how.ended_reason && { endedReason: how.ended_reason }),
      ...(how.comment && { comment: how.comment }),
    },
  })
}

export const paymentReversalPlugin: ApprovalPlugin<PaymentReversePayload> = {
  key: PAYMENT_REVERSE_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'edit' },
  payload: paymentReversePayload,
  subject: (p) => ({ type: PAYMENT_TARGET, id: p.paymentId }),
  describe: describeReversal,
  // The engine keeps the asker out; whoever recorded the payment is kept out here (0084).
  async excluded(tx, ctx, p) {
    const pay = await paymentFacts(tx, inOrganization(ctx.organizationId), p.paymentId)
    return pay ? [{ userId: pay.recordedByUserId, reason: REVERSAL_RECORDER_EXCLUDED }] : []
  },
  execute: executeReversal,
  released: releasedReversal,
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== PAYMENT_TARGET) return { applies: false, entityId: null }
    const pay = await paymentFacts(tx, ctx, subject.id)
    if (!pay) throw notFound()
    return { applies: true, entityId: pay.entityId }
  },
}
