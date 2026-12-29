import {
  BILL_CHANGED_MESSAGE,
  billApprovedNotice,
  billDeliveryGoneMessage,
  clearedValue,
  Decimal,
  journalAccountOffMessage,
  journalRef,
  oldBooksOverMessage,
  toMoneyString,
  VAT_ON_COSTS_CHANGED_MESSAGE,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import {
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  type Released,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { vendorBills } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  booksClosedError,
  closedFor,
  holdBooks,
  post,
  readBooks,
  unusableAccount,
} from '@/modules/ledger/seam'
import type { BillPayload } from './approvals-keys'
import { BILL_TARGET } from './approvals-keys'
import { oldBooksShortfall } from './old-books'
import { inCompanies } from './scope'
import { vendorTaxSummaryOf } from './vendor-tax'

// The last approval of a bill (Finance slice 8 plan §5 "Approval plug-in"; decision 0079), in the
// approving transaction, as the maker. Lock order, as a draft's (§12): the company's posting lock
// (shared), the bill FOR UPDATE, every project it names FOR KEY SHARE in id order, its PO FOR
// UPDATE and the PO's live delivery lines FOR SHARE, then the books row FOR SHARE (and, inside
// `post`, the key's lock). Then:
//   1. Re-checked, each a StaleError with words the maker can act on: still waiting at the version
//      sent, the company in the maker's scope, the books started and the bill date open (a month
//      locked since expires the request with the lock's words), the vendor live, every delivery
//      it takes still live, every account still on in the company.
//   2. Each take's 2120 value worked out with `clearedValue` against approved bills only, each PO
//      line's as their sum (0079).
//   3. VAT on costs copied from Books settings (Q7); approved, by whom and when (`now()`, the
//      transaction's start: 0108 lets the cleared values be written only then); the cleared
//      values; the entry posted, dated the bill date; audited with the approvers.
// `releaseBill` hands a waiting bill back as a draft when its request ends without approving it.

const stale = (note: string) => new StaleError(note, { note })

type Locked = typeof vendorBills.$inferSelect

/** The bill's company, read before any lock (the company's posting lock comes first). */
export async function companyOf(tx: DbOrTx, organizationId: string, billId: string) {
  const [row] = await tx
    .select({ entityId: vendorBills.entityId })
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, billId)))
  return row?.entityId ?? null
}

export async function lockBill(tx: DbOrTx, organizationId: string, billId: string) {
  const [row] = await tx
    .select()
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, billId)))
    .for('update')
  return row ?? null
}

/** The bill's projects FOR KEY SHARE in id order, then its PO FOR UPDATE and delivery lines. */
async function holdWhatItNames(tx: DbOrTx, organizationId: string, bill: Locked) {
  await tx.execute(sql`
    select p.id from projects p
    where p.organization_id = ${organizationId} and p.id in (
      select l.project_id from vendor_bill_lines l
      where l.organization_id = ${organizationId} and l.bill_id = ${bill.id}
        and l.project_id is not null
      union
      select o.project_id from purchase_orders o
      where o.organization_id = ${organizationId} and o.id = ${bill.purchaseOrderId})
    order by p.id
    for key share
  `)
  if (!bill.purchaseOrderId) return
  await tx.execute(sql`
    select id from purchase_orders
    where organization_id = ${organizationId} and id = ${bill.purchaseOrderId}
    for update
  `)
  await tx.execute(sql`
    select gl.id from goods_receipt_lines gl
    join goods_receipts g on g.organization_id = gl.organization_id and g.id = gl.receipt_id
    where gl.organization_id = ${organizationId} and gl.purchase_order_id = ${bill.purchaseOrderId}
      and g.reversed_at is null
    order by gl.id
    for share of gl
  `)
}

type Take = {
  id: string
  bill_line_id: string
  goods_receipt_line_id: string
  reference: string
  reversed: boolean
  quantity: string
  accepted: string
  rate: string
  value: string
  /** What approved (or later), non-void bills other than this one took from the delivery line. */
  billed_quantity: string
  billed_cleared: string
}

/** The bill's takes in bill-line then oldest-delivery order, with each delivery line's state. */
async function takesOf(tx: DbOrTx, organizationId: string, billId: string): Promise<Take[]> {
  const result = await tx.execute<Take>(sql`
    select t.id, t.bill_line_id, t.goods_receipt_line_id, g.reference,
      g.reversed_at is not null as reversed, t.quantity::text,
      gl.quantity_accepted::text as accepted, gl.rate::text, gl.value::text,
      coalesce((select sum(o.quantity) from vendor_bill_receipt_lines o
        join vendor_bills v on v.organization_id = o.organization_id and v.id = o.bill_id
        where o.organization_id = t.organization_id
          and o.goods_receipt_line_id = t.goods_receipt_line_id and o.bill_id <> t.bill_id
          and v.status::text in ('approved', 'part_paid', 'paid')), 0)::text as billed_quantity,
      coalesce((select sum(o.cleared_ngn) from vendor_bill_receipt_lines o
        join vendor_bills v on v.organization_id = o.organization_id and v.id = o.bill_id
        where o.organization_id = t.organization_id
          and o.goods_receipt_line_id = t.goods_receipt_line_id and o.bill_id <> t.bill_id
          and v.status::text in ('approved', 'part_paid', 'paid')), 0)::text as billed_cleared
    from vendor_bill_receipt_lines t
    join vendor_bill_lines l on l.organization_id = t.organization_id and l.id = t.bill_line_id
    join goods_receipts g on g.organization_id = t.organization_id and g.id = t.goods_receipt_id
    join goods_receipt_lines gl on gl.organization_id = t.organization_id
      and gl.id = t.goods_receipt_line_id
    where t.organization_id = ${organizationId} and t.bill_id = ${billId}
    order by l.position, g.received_on, g.received_at, g.id, gl.id
  `)
  return result.rows
}

/**
 * Pure (0079): each take's cleared value, in order, counting earlier takes of this bill on the
 * same delivery line as already cleared; and each bill line's sum.
 */
export function clearTakes(takes: readonly Take[]): {
  byTake: Map<string, string>
  byLine: Map<string, string>
} {
  const already = new Map<string, { quantity: Decimal; cleared: Decimal }>()
  const byTake = new Map<string, string>()
  const byLine = new Map<string, Decimal>()
  for (const t of takes) {
    const was = already.get(t.goods_receipt_line_id) ?? {
      quantity: new Decimal(t.billed_quantity),
      cleared: new Decimal(t.billed_cleared),
    }
    const cleared = clearedValue(
      { quantity: t.quantity },
      { quantityAccepted: t.accepted, rate: t.rate, value: t.value },
      { quantity: was.quantity.toFixed(3), cleared: was.cleared.toFixed(2) },
    )
    byTake.set(t.id, cleared)
    byLine.set(t.bill_line_id, (byLine.get(t.bill_line_id) ?? new Decimal(0)).plus(cleared))
    already.set(t.goods_receipt_line_id, {
      quantity: was.quantity.plus(t.quantity),
      cleared: was.cleared.plus(cleared),
    })
  }
  return {
    byTake,
    byLine: new Map([...byLine].map(([k, v]) => [k, toMoneyString(v)])),
  }
}

/** The accounts the bill's account and old-books lines name. */
async function namedAccounts(tx: DbOrTx, organizationId: string, billId: string) {
  const result = await tx.execute<{ account_id: string }>(sql`
    select distinct account_id from vendor_bill_lines
    where organization_id = ${organizationId} and bill_id = ${billId} and account_id is not null
  `)
  return result.rows.map((r) => r.account_id)
}

/** Re-checks the bill's old-books lines against 2110 left in the company; stale if over. */
async function checkOldBooks(tx: DbOrTx, org: string, entityId: string, billId: string) {
  const result = await tx.execute<{ position: number; amount: string }>(sql`
    select position, amount::text from vendor_bill_lines
    where organization_id = ${org} and bill_id = ${billId} and kind::text = 'old_books'
    order by position`)
  const left = await oldBooksShortfall(tx, org, entityId, result.rows, billId)
  if (left !== null) throw stale(oldBooksOverMessage(left))
}

/** The request's last approver: the decision recorded just before execute runs. */
export async function lastApprover(tx: DbOrTx, organizationId: string, requestId: string | null) {
  if (!requestId) return null
  const result = await tx.execute<{ user_id: string; member_name: string }>(sql`
    select user_id, member_name from approval_decisions
    where organization_id = ${organizationId} and request_id = ${requestId}
      and decision = 'approve'
    order by position desc, created_at desc
    limit 1
  `)
  const r = result.rows[0]
  return r ? { userId: r.user_id, name: r.member_name } : null
}

/** The company's VAT on costs (Books settings); null before its books exist. */
export async function vatOnCostsOf(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute<{ vat_on_costs: 'add_to_cost' | 'claim_back' }>(sql`
    select vat_on_costs::text as vat_on_costs from books_settings
    where organization_id = ${organizationId} and entity_id = ${entityId}
  `)
  return result.rows[0]?.vat_on_costs ?? null
}

/** One bound array literal per column ('{a,b}'): the values are uuids and money from Postgres. */
const arrayOf = (values: readonly string[]) => `{${values.join(',')}}`

/** Every take's and line's cleared value in two statements (a 100-line bill is 300 rows). */
async function writeCleared(
  tx: DbOrTx,
  organizationId: string,
  cleared: ReturnType<typeof clearTakes>,
) {
  const write = async (
    table: 'vendor_bill_receipt_lines' | 'vendor_bill_lines',
    m: Map<string, string>,
  ) => {
    if (m.size === 0) return
    await tx.execute(sql`
      update ${sql.raw(table)} t set cleared_ngn = v.value, updated_at = now()
      from unnest(${arrayOf([...m.keys()])}::uuid[], ${arrayOf([...m.values()])}::numeric[])
        as v(id, value)
      where t.organization_id = ${organizationId} and t.id = v.id`)
  }
  await write('vendor_bill_receipt_lines', cleared.byTake)
  await write('vendor_bill_lines', cleared.byLine)
}

/** The company is live and still in the maker's companies (execute runs as the maker). */
export async function companyStillInScope(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  entityId: string,
): Promise<boolean> {
  const inScope = await tx.execute(sql`
    select 1 from entities e where e.organization_id = ${ctx.organizationId} and e.id = ${entityId}
      and e.archived_at is null and ${inCompanies(ctx.member, sql`e.id`)}`)
  return inScope.rows.length > 0
}

/** Approves and posts the bill. See the steps above. */
export async function approveBill(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: BillPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const entityId = await companyOf(tx, org, p.billId)
  if (!entityId) throw stale(BILL_CHANGED_MESSAGE)
  await holdBooks(tx, org, entityId)
  const bill = await lockBill(tx, org, p.billId)
  if (bill?.status !== 'waiting' || bill.version !== p.version) throw stale(BILL_CHANGED_MESSAGE)
  if (!(await companyStillInScope(tx, ctx, entityId))) throw stale(BILL_CHANGED_MESSAGE)
  await holdWhatItNames(tx, org, bill)
  const books = await readBooks(tx, org, entityId)
  if (!books?.startedAt) throw stale(BILL_CHANGED_MESSAGE)
  const closed = closedFor(books, bill.billDate)
  if (closed) throw stale(booksClosedError(books, closed, bill.billDate).message)
  const vendor = await vendorTaxSummaryOf(tx, org, bill.vendorId)
  if (!vendor || vendor.archived) throw stale(BILL_CHANGED_MESSAGE)
  const takes = await takesOf(tx, org, bill.id)
  const gone = takes.find((t) => t.reversed)
  if (gone) throw stale(billDeliveryGoneMessage(gone.reference))
  const off = await unusableAccount(tx, org, entityId, await namedAccounts(tx, org, bill.id))
  if (off) throw stale(journalAccountOffMessage(`${off.code} ${off.name}`, books.companyName))
  const cleared = clearTakes(takes)
  // 2110 can move after sending (a journal, another approval): the old-books lines must still fit.
  await checkOldBooks(tx, org, entityId, bill.id)
  // The approver read how the VAT posts; a setting changed since would post it otherwise.
  const vatOnCosts = await vatOnCostsOf(tx, org, entityId)
  if (!vatOnCosts) throw stale(BILL_CHANGED_MESSAGE)
  if (vatOnCosts !== p.vatOnCosts) throw stale(VAT_ON_COSTS_CHANGED_MESSAGE)
  // execute runs as the maker; the approval itself is the last approver's act (History, audit).
  const maker = actorOf(ctx)
  const approver = (await lastApprover(tx, org, meta.approvalRequestId)) ?? maker
  await tx
    .update(vendorBills)
    .set({
      status: 'approved',
      approvedAt: sql`now()`,
      approvedByUserId: approver.userId,
      vatOnCosts,
      version: sql`${vendorBills.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, bill.id)))
  await writeCleared(tx, org, cleared)
  const posted = await post(
    tx,
    { organizationId: org, ...actorOf(ctx) },
    {
      source: 'vendor_bill',
      id: bill.id,
      event: 'recorded',
    },
  )
  if (posted.outcome !== 'posted') throw stale(BILL_CHANGED_MESSAGE)
  const number = journalRef(posted.number)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.bill.approved',
    actor: approver,
    target: { type: BILL_TARGET, id: bill.id, label: bill.number },
    metadata: {
      entityId,
      vendorId: bill.vendorId,
      entryId: posted.entryId,
      entry: number,
      billDate: bill.billDate,
      total: bill.total,
      cleared: toMoneyString(
        [...cleared.byLine.values()].reduce((t, v) => t.plus(v), new Decimal(0)),
      ),
      vatOnCosts,
      maker,
      ...approvalMetadata(meta),
    },
  })
  const notice = billApprovedNotice(bill.number, number)
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}

export type EndedRow = {
  status: string
  ended_reason: string | null
  rejected_by_id: string | null
  rejected_by: string | null
  comment: string | null
  maker_id: string
  maker_name: string
}

export async function howItEnded(tx: DbOrTx, organizationId: string, requestId: string) {
  const result = await tx.execute<EndedRow>(sql`
    select q.status::text as status, q.ended_reason::text as ended_reason,
      d.user_id as rejected_by_id, d.member_name as rejected_by, d.comment,
      q.maker_user_id as maker_id, q.maker_name
    from approval_requests q
    left join lateral (
      select x.user_id, x.member_name, x.comment from approval_decisions x
      where x.organization_id = q.organization_id and x.request_id = q.id
        and x.decision = 'reject'
      order by x.created_at desc limit 1
    ) d on true
    where q.organization_id = ${organizationId} and q.id = ${requestId}
  `)
  return result.rows[0] ?? null
}

/** Who handed the bill back: the rejecter, the maker who cancelled, else the system. */
export function endedBy(how: EndedRow): { userId: string | null; name: string } {
  if (how.status === 'rejected' && how.rejected_by) {
    return { userId: how.rejected_by_id, name: how.rejected_by }
  }
  if (how.status === 'cancelled' && how.ended_reason === 'maker') {
    return { userId: how.maker_id, name: how.maker_name }
  }
  return { userId: null, name: 'System' }
}

/**
 * The request ended without approving it (rejected, expired, cancelled, or its maker left): the
 * bill is a draft again, its lines and takes kept, and still names the request it came back from
 * (the bill page's "Rejected by …"). Same lock order as approve. A bill already moved on is left
 * alone. Audited `finance.bill.sent_back` with how it ended and the rejection's comment, except
 * when the bill's own void cancelled it (the void is the event).
 */
export async function releaseBill(
  tx: DbOrTx,
  organizationId: string,
  p: BillPayload,
  ended: Released,
): Promise<void> {
  const entityId = await companyOf(tx, organizationId, p.billId)
  if (!entityId) return
  await holdBooks(tx, organizationId, entityId)
  const bill = await lockBill(tx, organizationId, p.billId)
  if (bill?.status !== 'waiting' || bill.approvalRequestId !== ended.requestId) return
  await tx
    .update(vendorBills)
    .set({ status: 'draft', version: sql`${vendorBills.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(vendorBills.organizationId, organizationId), eq(vendorBills.id, bill.id)))
  const how = await howItEnded(tx, organizationId, ended.requestId)
  if (!how || (how.status === 'cancelled' && how.ended_reason === 'stale')) return
  await recordAudit(tx, {
    organizationId,
    action: 'finance.bill.sent_back',
    actor: endedBy(how),
    target: { type: BILL_TARGET, id: bill.id, label: bill.number },
    metadata: {
      entityId,
      approvalRequestId: ended.requestId,
      ended: how.status,
      ...(how.ended_reason && { endedReason: how.ended_reason }),
      ...(how.comment && { comment: how.comment }),
    },
  })
}
