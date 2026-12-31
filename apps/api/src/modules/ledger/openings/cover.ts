import { type LedgerEvent, type LedgerSource, REVERSAL_EVENTS } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { lagosDay, uuidArray } from './sql'

// The covered links (Finance slice 3 plan §2 "Covered or posted, on approval", decisions 0057 and
// 0068), written in the approving transaction once the books start: every posting key of the
// company whose money is inside the opening balances gets a `covered` link, so it never posts.
// The worked-out lines count exactly these keys (worked-out.ts; the property test ties the two):
//   receipt · recorded           received on or before S
//   opening_position · imported  every opening that exists (imports are refused while sent, Q1)
//   receipt · reversed           the reversal's Lagos day on or before S
//   refund · due                 the ending dated on or before S
//   refund_payment · paid        paid on or before S
//   grn · received               in the counted set, or reversed on or before S
//   grn · reversed               reversed on or before S
//   unmatched_money · received   Paystack money queued, paid on or before S (slice 12): the cash is
//                                in the gateway's opening balance; matching it debits opening
//                                balance equity (slice 13, receipt-debit.ts, owner Q1). Not a
//                                row a reversal queued again (`reversed_receipt_id`): its money
//                                moved with the reversal, which is covered or posted on its own
//   paystack_transaction · fee   Paystack's fee on money paid on or before S (slice 13), its fee
//                                known: inside the gateway's opening balance, which is net of it
//   paystack_settlement · settled  a payout dated on or before S (slice 13): in the bank already
// Everything else has no link and is a catch-up candidate. One INSERT … SELECT per kind, skipping
// keys that already have a link (a reversal under either of its events), so it can run twice.

export type CoverInput = {
  organizationId: string
  entityId: string
  startOn: string
  countedGrnIds: readonly string[]
}

type Kind = { source: LedgerSource; event: LedgerEvent; rows: SQL }

function kinds(input: CoverInput): Kind[] {
  const { organizationId: org, entityId, startOn } = input
  return [
    {
      source: 'receipt',
      event: 'recorded',
      rows: sql`select r.id from receipts r
        where r.organization_id = ${org} and r.entity_id = ${entityId} and r.kind = 'receipt'
          and r.received_on <= ${startOn}`,
    },
    {
      source: 'opening_position',
      event: 'imported',
      rows: sql`select r.id from receipts r
        where r.organization_id = ${org} and r.entity_id = ${entityId} and r.kind = 'opening'`,
    },
    {
      source: 'receipt',
      event: 'reversed',
      rows: sql`select r.id from receipt_reversals v
        join receipts r on r.organization_id = v.organization_id and r.id = v.receipt_id
        where v.organization_id = ${org} and r.entity_id = ${entityId}
          and ${lagosDay('v.created_at')} <= ${startOn}`,
    },
    {
      source: 'refund',
      event: 'due',
      rows: sql`select f.id from refunds f
        join subscription_endings e on e.organization_id = f.organization_id and e.id = f.ending_id
        where f.organization_id = ${org} and f.entity_id = ${entityId} and e.ended_on <= ${startOn}`,
    },
    {
      source: 'refund_payment',
      event: 'paid',
      rows: sql`select p.id from refund_payments p
        where p.organization_id = ${org} and p.entity_id = ${entityId} and p.paid_on <= ${startOn}`,
    },
    {
      source: 'grn',
      event: 'received',
      rows: sql`select g.id from goods_receipts g
        where g.organization_id = ${org} and g.entity_id = ${entityId}
          and (g.id = any(${uuidArray(input.countedGrnIds)})
            or (g.reversed_at is not null and ${lagosDay('g.reversed_at')} <= ${startOn}))`,
    },
    {
      source: 'grn',
      event: 'reversed',
      rows: sql`select g.id from goods_receipts g
        where g.organization_id = ${org} and g.entity_id = ${entityId}
          and g.reversed_at is not null and ${lagosDay('g.reversed_at')} <= ${startOn}`,
    },
    {
      source: 'unmatched_money',
      event: 'received',
      rows: sql`select u.id from unmatched_money u
        where u.organization_id = ${org} and u.entity_id = ${entityId}
          and u.received_on <= ${startOn} and u.reversed_receipt_id is null`,
    },
    {
      source: 'paystack_transaction',
      event: 'fee',
      rows: sql`select t.id from paystack_transactions t
        where t.organization_id = ${org} and t.entity_id = ${entityId}
          and t.fees is not null and t.received_on <= ${startOn}`,
    },
    {
      source: 'paystack_settlement',
      event: 'settled',
      rows: sql`select s.id from paystack_settlements s
        where s.organization_id = ${org} and s.entity_id = ${entityId}
          and s.settled_on <= ${startOn}`,
    },
  ]
}

/** A reversal's key is one record either way: mirrored or posted fresh (post.ts SAME_KEY). */
const SAME_KEY: Partial<Record<LedgerEvent, readonly LedgerEvent[]>> = {
  reversed: REVERSAL_EVENTS,
}

const eventList = (events: readonly LedgerEvent[]) =>
  sql.join(
    events.map((e) => sql`${e}::ledger_event`),
    sql`, `,
  )

/** Writes the covered links; returns how many were written per `source · event`. */
export async function writeCoveredLinks(
  tx: DbOrTx,
  input: CoverInput,
): Promise<Record<string, number>> {
  const written: Record<string, number> = {}
  for (const k of kinds(input)) {
    const events = SAME_KEY[k.event] ?? [k.event]
    const result = await tx.execute(sql`
      insert into posting_links (organization_id, entity_id, source_type, source_id, event, outcome)
      select ${input.organizationId}, ${input.entityId}, ${k.source}::ledger_source, src.id,
        ${k.event}::ledger_event, 'covered'
      from (${k.rows}) src
      where not exists (select 1 from posting_links l
        where l.organization_id = ${input.organizationId} and l.source_type = ${k.source}::ledger_source
          and l.source_id = src.id and l.event in (${eventList(events)}))
    `)
    written[`${k.source} · ${k.event}`] = result.rowCount ?? 0
  }
  return written
}
