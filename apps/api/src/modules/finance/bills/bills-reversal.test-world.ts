import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { TestUser } from '@/test/factories'
import { approveAs } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, payWorld, TOTAL } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'

// Helpers for the payment reversal tests (Finance slice 9 PR 3, decision 0084): BILL-0001 paid by
// Tunde (in full, or `settle`), a reversal asked as Tunde, and the reversal's stored row and entry.

export const WHY = 'Paid against the wrong bill.'
export const HALF = '10535000.00'

/** The pay world with BILL-0001 paid `settle` (all of it by default) by `by` on PAID_ON. */
export async function paidWorld(tx: DbOrTx, o: { settle?: string; by?: 'tunde' | 'owner' } = {}) {
  const w = await payWorld(tx)
  const user = o.by === 'owner' ? w.org.owner : w.tunde.user
  const out = await payAs(tx, w, await payInput(w, w.billId, o.settle ?? TOTAL), PAID_ON, user)
  return { ...w, paymentId: out.paymentId }
}
export type PaidWorld = Awaited<ReturnType<typeof paidWorld>>

/** Asks to reverse the payment as `user` (Tunde) at the bill's current version. */
export async function askReversal(
  w: BillsWorld & { billId: string },
  paymentId: string,
  user: TestUser = w.tunde.user,
) {
  const row = await w.billRow(w.billId)
  const out = await w.client(user).finance.bills.reversePayment({
    paymentId,
    billVersion: row.version,
    reason: WHY,
  })
  const requestId = out.bill.payments.find((p) => p.id === paymentId)?.reversal?.requestId
  if (!requestId) throw new Error('the reversal is not waiting')
  return { out, requestId, version: row.version }
}

/** Asks as Tunde and approves as the owner. */
export async function reverseAs(w: PaidWorld, paymentId = w.paymentId, approver = w.org.owner) {
  const { requestId } = await askReversal(w, paymentId)
  return approveAs(await w.ctx(approver), requestId)
}

export async function reversalRows(tx: DbOrTx, orgId: string, paymentId: string) {
  const result = await tx.execute<{
    reversed_on: string
    reason: string
    asked_by: string
    reversed_by: string
  }>(sql`
    select reversed_on::text, reason, asked_by_user_id as asked_by,
      reversed_by_user_id as reversed_by
    from bill_payment_reversals where organization_id = ${orgId} and payment_id = ${paymentId}`)
  return result.rows
}

/** The payment's entry for `event`, its lines in order, with the entry it reverses. */
export async function paymentEntryOf(tx: DbOrTx, orgId: string, paymentId: string, event: string) {
  const result = await tx.execute<{
    id: string
    code: string
    debit: string
    credit: string
    contact: string | null
    entry_date: string
    reverses: string | null
    reason: string | null
    description: string
  }>(sql`
    select e.id, a.code, l.debit::text, l.credit::text, l.contact_id as contact,
      e.entry_date::text, e.reverses_entry_id as reverses, e.reason, e.description
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${orgId} and e.source_type = 'bill_payment'
      and e.source_id = ${paymentId} and e.event = ${event}
    order by l.position`)
  return result.rows
}

/** The request's status, how it ended and the stale note the asker reads. */
export async function requestOf(tx: DbOrTx, requestId: string) {
  const r = await tx.execute<{ status: string; ended_reason: string | null; note: string | null }>(
    sql`select q.status::text, q.ended_reason::text,
      (select a.metadata->>'note' from audit_events a where a.organization_id = q.organization_id
        and a.action = 'approval.expired' and a.metadata->>'approvalRequestId' = q.id::text
        limit 1) as note
    from approval_requests q where q.id = ${requestId}`,
  )
  return r.rows[0]
}
