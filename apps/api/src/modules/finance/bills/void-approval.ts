import {
  type ApprovalChange,
  billAlreadyVoidMessage,
  billVoidAccountOffMessage,
  billVoidApprovalTitle,
  billVoidApprovedNotice,
  billVoidChangedMessage,
  billVoidPaidMessage,
  billVoidScopeMessage,
  dueDateText,
  journalRef,
  moneyText,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import {
  type ApprovalPlugin,
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  type Released,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { vendorBills } from '@/db/schema'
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
import { billForApproval } from './approvals'
import {
  BILL_TARGET,
  BILL_VOID_ACTION,
  type BillVoidPayload,
  billVoidPayload,
} from './approvals-keys'
import {
  companyOf,
  companyStillInScope,
  endedBy,
  howItEnded,
  lastApprover,
  lockBill,
} from './approve'
import { readBill } from './read'

// `finance.bill.void` (decision 0082, owner 29 Dec; Finance slice 8 plan §5 addendum): voiding an
// approved bill takes its entry out of the books, so it is maker-checker like approving it. Any
// amount, one step, Finance or Owner by default; refused with no rule and with nobody else to
// approve. The engine keeps the asker from approving. The waiting request holds nothing on the
// bill (an approved bill is frozen, 0108); bills.void refuses a second void while it waits, and
// slice 9's payment must too (seam.ts `voidWaitingFor`).
//
// The last approval runs in the approving transaction as the asker. Lock order, as bills.void and
// approve.ts: the organization and the request (the engine's decide), the company's posting lock
// (shared), then the bill FOR UPDATE. Re-checked, each a StaleError the asker can act on: still
// approved at the version asked, not paid, the company in the asker's scope, today (Lagos, on the
// database clock) in an open month, and every account its entry names still usable in the company
// (the mirror posts to them; journal_lines_valid would otherwise refuse it). Then the bill is void, by the last approver, with the asked reason; the mirror
// posts dated the Lagos day of the approval (the source reads `voided_at`, the transaction's
// start), naming this request; audited as the last approver with the asker beside.

const stale = (note: string) => new StaleError(note, { note })

const naira = (v: string) => moneyText(v, 'NGN')

/**
 * Lagos today on the database clock, the clock `voided_at = now()` dates the mirror by, so the
 * open-month check and the mirror's date can't straddle midnight differently.
 */
export async function lagosTodayOf(tx: DbOrTx): Promise<string> {
  const result = await tx.execute<{ day: string }>(
    sql`select (now() at time zone 'Africa/Lagos')::date::text as day`,
  )
  const day = result.rows[0]?.day
  if (!day) throw new Error('no database clock')
  return day
}

/** The first of the bill's entry's accounts no longer usable in the company, if any. */
export async function entryAccountOff(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  billId: string,
) {
  const result = await tx.execute<{ account_id: string }>(sql`
    select distinct l.account_id from posting_links p
    join journal_lines l on l.organization_id = p.organization_id and l.entry_id = p.entry_id
    where p.organization_id = ${organizationId} and p.source_type::text = 'vendor_bill'
      and p.source_id = ${billId} and p.event::text = 'recorded' and p.outcome::text = 'posted'
  `)
  return unusableAccount(
    tx,
    organizationId,
    entityId,
    result.rows.map((r) => r.account_id),
  )
}

/** The bill's own entry number ("JE-0215"), for the request and the toast. */
async function recordedEntry(tx: DbOrTx, organizationId: string, billId: string) {
  const result = await tx.execute<{ number: number; entry_date: string }>(sql`
    select j.number, j.entry_date::text from posting_links p
    join journal_entries j on j.organization_id = p.organization_id and j.id = p.entry_id
    where p.organization_id = ${organizationId} and p.source_type::text = 'vendor_bill'
      and p.source_id = ${billId} and p.event::text = 'recorded' and p.outcome::text = 'posted'
  `)
  const r = result.rows[0]
  return r ? { number: journalRef(Number(r.number)), on: r.entry_date } : null
}

export async function describeBillVoid(tx: DbOrTx, ctx: ServiceContext, p: BillVoidPayload) {
  if (!(await billForApproval(tx, ctx, p.billId))) throw notFound()
  const b = await readBill(tx, ctx, p.billId)
  const entry = await recordedEntry(tx, ctx.organizationId, b.id)
  const row = (field: string, after: string): ApprovalChange => ({ field, before: null, after })
  const changes: ApprovalChange[] = [
    row('Company', b.companyName),
    row('Vendor', b.vendor.name),
    row('Invoice', `${b.invoiceNumber} · dated ${dueDateText(b.invoiceDate)}`),
    row('Bill date', dueDateText(b.billDate)),
    row('Total', naira(b.total)),
  ]
  if (entry) {
    changes.push(
      row(
        'Entry',
        `${entry.number} of ${dueDateText(entry.on)}, reversed on the day it's approved`,
      ),
    )
  }
  changes.push(row(`You owe ${b.vendor.name}`, `${naira(b.total)} comes off`))
  if (b.lines.some((l) => l.kind === 'po')) {
    changes.push(row('Goods received', 'What it billed on the PO is free to bill again'))
  }
  // The reason is the request's own (its Why?, on the detail and in the emails), not a row.
  return {
    entityId: b.entityId,
    summary: {
      title: billVoidApprovalTitle(b.number, b.vendor.name),
      recordLabel: b.number,
      recordLink: `/finance/bills/${b.id}`,
      amount: { value: b.total, currency: 'NGN' as const, ngnValue: b.total },
      changes,
      actionLabel: `Void ${naira(b.total)} bill`,
    },
  }
}

/** Voids the bill and posts its mirror. See the steps above. */
export async function executeBillVoid(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: BillVoidPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const entityId = await companyOf(tx, org, p.billId)
  if (!entityId) throw new StaleError('The bill is gone')
  await holdBooks(tx, org, entityId)
  const bill = await lockBill(tx, org, p.billId)
  if (!bill) throw new StaleError('The bill is gone')
  if (bill.status === 'void') throw stale(billAlreadyVoidMessage(bill.number))
  if (bill.status === 'part_paid' || bill.status === 'paid') {
    throw stale(billVoidPaidMessage(bill.number))
  }
  if (bill.status !== 'approved' || bill.version !== p.version) {
    throw stale(billVoidChangedMessage(bill.number))
  }
  const books = await readBooks(tx, org, entityId)
  if (!(await companyStillInScope(tx, ctx, entityId))) {
    throw stale(billVoidScopeMessage(books?.companyName ?? 'this company'))
  }
  // The mirror is dated today in Lagos: a month locked since the ask refuses it in the lock's words.
  const today = await lagosTodayOf(tx)
  const closed = books ? closedFor(books, today) : null
  if (books && closed) throw stale(booksClosedError(books, closed, today).message)
  const off = await entryAccountOff(tx, org, entityId, bill.id)
  if (off) {
    const company = books?.companyName ?? 'this company'
    throw stale(billVoidAccountOffMessage(bill.number, `${off.code} ${off.name}`, company))
  }
  // execute runs as the asker; the void itself is the last approver's act (History, audit).
  const maker = actorOf(ctx)
  const approver = (await lastApprover(tx, org, meta.approvalRequestId)) ?? maker
  await tx
    .update(vendorBills)
    .set({
      status: 'void',
      voidedAt: sql`now()`,
      voidedByUserId: approver.userId,
      voidReason: p.reason,
      updatedByUserId: approver.userId,
      version: sql`${vendorBills.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, bill.id)))
  const posted = await post(
    tx,
    { organizationId: org, ...maker },
    { source: 'vendor_bill', id: bill.id, event: 'voided' },
  )
  if (posted.outcome !== 'posted') throw stale(billVoidChangedMessage(bill.number))
  const mirror = journalRef(posted.number)
  const original = (await recordedEntry(tx, org, bill.id))?.number ?? 'its entry'
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.bill.voided',
    actor: approver,
    target: { type: BILL_TARGET, id: bill.id, label: bill.number },
    metadata: {
      entityId,
      vendorId: bill.vendorId,
      was: bill.status,
      reason: p.reason,
      total: bill.total,
      entryId: posted.entryId,
      entry: mirror,
      reverses: original,
      maker,
      ...approvalMetadata(meta),
    },
  })
  const notice = billVoidApprovedNotice(bill.number, mirror, original)
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}

/**
 * The void request ended without voiding (rejected, expired, cancelled, or its asker left): the
 * bill was never touched, so only its history hears of it, with who ended it and any comment.
 */
export async function releasedBillVoid(
  tx: DbOrTx,
  organizationId: string,
  p: BillVoidPayload,
  ended: Released,
): Promise<void> {
  const [bill] = await tx
    .select({ number: vendorBills.number, entityId: vendorBills.entityId })
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, p.billId)))
  const how = await howItEnded(tx, organizationId, ended.requestId)
  if (!bill || !how) return
  await recordAudit(tx, {
    organizationId,
    action: 'finance.bill.void_ended',
    actor: endedBy(how),
    target: { type: BILL_TARGET, id: p.billId, label: bill.number },
    metadata: {
      entityId: bill.entityId,
      approvalRequestId: ended.requestId,
      ended: how.status,
      ...(how.ended_reason && { endedReason: how.ended_reason }),
      ...(how.comment && { comment: how.comment }),
    },
  })
}

export const billVoidPlugin: ApprovalPlugin<BillVoidPayload> = {
  key: BILL_VOID_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'edit' },
  payload: billVoidPayload,
  subject: (p) => ({ type: BILL_TARGET, id: p.billId }),
  describe: describeBillVoid,
  // The engine keeps the asker out; anyone else with Finance approve may decide (decision 0082).
  excluded: async () => [],
  execute: executeBillVoid,
  released: releasedBillVoid,
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== BILL_TARGET) return { applies: false, entityId: null }
    const b = await billForApproval(tx, ctx, subject.id)
    if (!b) throw notFound()
    return { applies: true, entityId: b.entity_id }
  },
}
