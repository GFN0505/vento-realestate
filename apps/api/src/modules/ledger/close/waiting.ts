import type { WaitingJournal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { DRAFT_TARGET, ENTRY_TARGET, JOURNAL_ACTION } from '../manual/keys'

// Journals waiting for approval, dated in the span (Finance slice 6 plan §5 "Notes, not items",
// owner Q4): manual journals sent and pending, and pending reversals whose date is in the span.
// A lock doesn't cancel them; one approved after the lock expires with the lock words. Finance
// slice 8: bills waiting for approval with a bill date in the span join them ("Bill BILL-0004 ·
// BUA Distributors Ltd"); approved after the lock, theirs expires too. Finance slice 9 (decision
// 0084): a bill payment's reversal waiting, its payment dated in the span, joins them, `on` the
// payment's day. Finance slice 10 (decision 0086): a WHT remittance's reversal the same way, `on`
// the remittance's day ("Reversal of WHT remittance · December 2026 · NRS · ref …"). Both are
// notes only: the mirror posts on the day it's approved, an open day, so locking the record's
// month changes nothing for them (only ended months can be locked, so "today in the span" never
// held).
// Endings aren't listed yet
// (a follow-up). Only requests still in time count (an unswept one past its
// expiry can't be approved).

const MAX_ROWS = 20

export async function waitingJournals(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  span: { from: string; through: string },
  /** At most this many rows (tests pass fewer to see the overflow). */
  max = MAX_ROWS,
): Promise<{ rows: WaitingJournal[]; more: number; moreBills: number }> {
  const result = await tx.execute<{
    kind: 'post' | 'reverse' | 'bill' | 'payment_reversal' | 'remittance_reversal'
    on_day: string
    description: string
    request_id: string
    draft_id: string | null
    entry_id: string | null
    bill_id: string | null
    bill_number: string | null
    total: number
    total_bills: number
  }>(sql`
    select w.*, (count(*) over ())::int as total,
      (count(*) filter (where w.kind in ('bill', 'payment_reversal')) over ())::int
        as total_bills
    from (
      select 'post' as kind, d.entry_on::text as on_day, d.description, r.id as request_id,
        d.id as draft_id, null::uuid as entry_id, null::uuid as bill_id, null::text as bill_number,
        r.created_at
      from approval_requests r
      join journal_drafts d on d.organization_id = r.organization_id and d.id = r.subject_id
      where r.organization_id = ${organizationId} and r.action_key = ${JOURNAL_ACTION}
        and r.subject_type = ${DRAFT_TARGET} and r.status = 'pending' and r.expires_at > now()
        and d.entity_id = ${entityId} and d.entry_on between ${span.from} and ${span.through}
      union all
      select 'reverse', (r.payload->>'on'), 'Reversal of ' || e.description, r.id, null, e.id,
        null, null, r.created_at
      from approval_requests r
      join journal_entries e on e.organization_id = r.organization_id and e.id = r.subject_id
      where r.organization_id = ${organizationId} and r.action_key = ${JOURNAL_ACTION}
        and r.subject_type = ${ENTRY_TARGET} and r.status = 'pending' and r.expires_at > now()
        and e.entity_id = ${entityId}
        and (r.payload->>'on') between ${span.from} and ${span.through}
      union all
      select 'bill', b.bill_date::text, 'Bill ' || b.number || ' · ' || c.name, r.id, null, null,
        b.id, b.number, r.created_at
      from approval_requests r
      join vendor_bills b on b.organization_id = r.organization_id and b.id = r.subject_id
      join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
      where r.organization_id = ${organizationId} and r.action_key = 'finance.bill.approve'
        and r.subject_type = 'vendor_bill' and r.status = 'pending' and r.expires_at > now()
        and b.entity_id = ${entityId} and b.bill_date between ${span.from} and ${span.through}
      union all
      select 'payment_reversal', p.paid_on::text, 'Reversal of payment on ' || b.number, r.id,
        null, null, b.id, b.number, r.created_at
      from approval_requests r
      join bill_payments p on p.organization_id = r.organization_id and p.id = r.subject_id
      join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
      where r.organization_id = ${organizationId}
        and r.action_key = 'finance.bill_payment.reverse' and r.subject_type = 'bill_payment'
        and r.status = 'pending' and r.expires_at > now() and p.entity_id = ${entityId}
        and p.paid_on between ${span.from} and ${span.through}
      union all
      select 'remittance_reversal', m.paid_on::text,
        'Reversal of WHT remittance · ' || trim(to_char(m.period_month, 'FMMonth YYYY')) || ' · '
          || case when m.authority::text = 'nrs' then 'NRS'
            when m.authority_state = 'FCT' then 'FCT IRS'
            else m.authority_state || ' State IRS' end
          || ' · ref ' || m.reference,
        r.id, null, null, null, null, r.created_at
      from approval_requests r
      join wht_remittances m on m.organization_id = r.organization_id and m.id = r.subject_id
      where r.organization_id = ${organizationId}
        and r.action_key = 'finance.wht_remittance.reverse' and r.subject_type = 'wht_remittance'
        and r.status = 'pending' and r.expires_at > now() and m.entity_id = ${entityId}
        and m.paid_on between ${span.from} and ${span.through}
    ) w
    order by w.on_day, w.created_at, w.request_id
    limit ${max}`)
  const rows = result.rows
  return {
    rows: rows.map((r) => ({
      kind: r.kind,
      on: r.on_day,
      description: r.description,
      requestId: r.request_id,
      draftId: r.draft_id,
      entryId: r.entry_id,
      ...((r.kind === 'bill' || r.kind === 'payment_reversal') && {
        billId: r.bill_id,
        billNumber: r.bill_number,
      }),
    })),
    more: Math.max(0, (rows[0]?.total ?? 0) - rows.length),
    // The overflow split by kind, so the journals sentence never counts a bill as a journal. A
    // remittance's reversal is counted with the journals: what waits is its mirror entry
    // (decision 0086).
    moreBills: Math.max(
      0,
      (rows[0]?.total_bills ?? 0) -
        rows.filter((r) => r.kind === 'bill' || r.kind === 'payment_reversal').length,
    ),
  }
}
