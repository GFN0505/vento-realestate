import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import type { TestUser } from '@/test/factories'
import { approveAs } from '../bills/bills.approve.test-world'
import { PAID_ON } from '../bills/bills.pay.test-world'
import { remitAs, remitIn, type TaxesWorld, taxesWorld } from './taxes.test-world'

// Helpers for the remittance reversal tests (Finance slice 10 PR 4, decision 0086): December's
// NRS WHT (₦892,000.00 over BUA's and Lagos Roofing's payments) remitted by Tunde on the payments'
// own day, so the mirror, dated today in Lagos, is never before it; a reversal asked as Tunde.

export const WHY = 'Recorded against the wrong bank account.'
/** The remittance's day: the payments' (20 Dec 2026), never after today. */
export const REMITTED_ON = PAID_ON

/** The Taxes world with December's NRS WHT remitted by `by` (Tunde) on REMITTED_ON. */
export async function remittedWorld(tx: DbOrTx, o: { by?: 'tunde' | 'owner'; ade?: boolean } = {}) {
  const w = await taxesWorld(tx, { ade: o.ade ?? false })
  const user = o.by === 'owner' ? w.org.owner : w.tunde.user
  const out = await remitAs(tx, w, remitIn(w, { paidOn: REMITTED_ON }), lagosTodayIso(), user)
  return { ...w, remittanceId: out.remittanceId }
}
export type RemittedWorld = Awaited<ReturnType<typeof remittedWorld>>

/** The pending reversal request of the remittance, if any. */
export async function pendingReversal(tx: DbOrTx, orgId: string, remittanceId: string) {
  const r = await tx.execute<{ id: string }>(sql`
    select id from approval_requests where organization_id = ${orgId}
      and action_key = 'finance.wht_remittance.reverse' and subject_id = ${remittanceId}
      and status = 'pending'`)
  return r.rows[0]?.id ?? null
}

/** Asks to reverse the remittance as `user` (Tunde). */
export async function askRemittanceReversal(
  tx: DbOrTx,
  w: TaxesWorld,
  remittanceId: string,
  user: TestUser = w.tunde.user,
  reason = WHY,
) {
  const out = await w.client(user).finance.taxes.reverseRemittance({ remittanceId, reason })
  const requestId = await pendingReversal(tx, w.org.id, remittanceId)
  if (!requestId) throw new Error('the reversal is not waiting')
  return { out, requestId }
}

/** Asks as Tunde and approves as `approver` (the owner), then runs the commit checks. */
export async function reverseRemittanceAs(
  tx: DbOrTx,
  w: RemittedWorld,
  approver: TestUser = w.org.owner,
) {
  const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
  const out = await approveAs(await w.ctx(approver), requestId)
  await settle(tx)
  return { ...out, requestId }
}

/** The remittance's entry for `event`, its lines in order, with the entry it reverses. */
export async function remittanceEntryOf(
  tx: DbOrTx,
  orgId: string,
  remittanceId: string,
  event: 'paid' | 'reversed',
) {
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
    where e.organization_id = ${orgId} and e.source_type = 'wht_remittance'
      and e.source_id = ${remittanceId} and e.event = ${event}
    order by l.position`)
  return result.rows
}

export async function remittanceReversalRows(tx: DbOrTx, orgId: string, remittanceId: string) {
  const result = await tx.execute<{
    reversed_on: string
    reason: string
    asked_by: string
    reversed_by: string
  }>(sql`
    select reversed_on::text, reason, asked_by_user_id as asked_by,
      reversed_by_user_id as reversed_by
    from wht_remittance_reversals
    where organization_id = ${orgId} and remittance_id = ${remittanceId}`)
  return result.rows
}

/** Marks the remittance's notes emailed as the drain does: `sent` and one `emailed` event each. */
export async function markEmailed(
  tx: DbOrTx,
  w: TaxesWorld,
  remittanceId: string,
  numbers?: number[],
) {
  const only = numbers ? sql`and number = any(${sql.param(numbers)}::int[])` : sql``
  const notes = await tx.execute<{ id: string; number: number; vendor_id: string }>(sql`
    update wht_credit_notes set email_status = 'sent', emailed_at = now(), updated_at = now()
    where organization_id = ${w.org.id} and remittance_id = ${remittanceId} ${only}
    returning id, number, vendor_id`)
  for (const n of notes.rows) {
    await tx.execute(sql`
      insert into audit_events (organization_id, actor_user_id, actor_name, action, target_type,
        target_id, target_label, metadata)
      values (${w.org.id}, ${w.tunde.user.id}, 'Tunde Bakare', 'finance.wht_credit_note.emailed',
        'wht_credit_note', ${n.id}, ${`WHT-CN-${String(n.number).padStart(4, '0')}`},
        ${JSON.stringify({ entityId: w.victoria.id, remittanceId, vendorId: n.vendor_id })}::jsonb)`)
  }
  return notes.rows
}
