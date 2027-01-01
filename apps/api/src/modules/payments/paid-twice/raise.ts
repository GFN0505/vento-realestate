import { type Currency, moneyText, PAID_TWICE_DAYS } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'

// Paid twice? (three ways to get paid, plan §8.8, adapted to bank first): called in the
// transaction that records a receipt, after it is written and under the sale's money lock (every
// receipt writer takes it), so two receipts racing on one sale see each other in either order.
// - A **Paystack** receipt (it names a Paystack transaction: a card, the buyer's own account,
//   the queue's Match) pairs with a **bank or foreign transfer** receipt on the sale for the same
//   amount dated within 7 days, else with a buyer's waiting "I've sent it" for that amount
//   (decision 0097 leaves such notices waiting for this).
// - A **bank or foreign transfer** receipt pairs with a Paystack receipt for the same amount
//   within 7 days, unless that Paystack receipt was already raised against the notice this
//   receipt just closed (the same two payments, raised once).
// Days are when the money arrived (decision 1 of 1 Jan): a Paystack receipt's paid-at day in
// Lagos (`paystack_transactions.received_on`), not the day it was matched; a bank receipt's own
// received_on.
// At most one check per new receipt: the nearest in date, then the newest. Reversed receipts and
// opening positions never pair. Both payments stay; the second is credit on the sale; nothing is
// refunded or reversed here.

export const PAID_TWICE_TARGET = 'paid_twice_check'

type New = {
  id: string
  entity_id: string
  subscription_id: string
  amount: string
  currency: Currency
  received_on: string
  paystack: boolean
  transfer: boolean
}

export type RaiseInput = {
  organizationId: string
  receiptId: string
  actor: AuditActor
  /** The transfer notice this receipt closed in the same transaction (decision 0097). */
  closedNoticeId?: string | null
}

/** Raises the check this receipt makes, if any; its id. */
export async function raisePaidTwice(tx: DbOrTx, i: RaiseInput): Promise<string | null> {
  const org = i.organizationId
  const r = await tx.execute<New>(sql`select r.id, r.entity_id, r.subscription_id,
      r.amount::text as amount, r.currency, ${moneyDay(sql`r`, sql`t`)}::text as received_on,
      r.paystack_transaction_id is not null as paystack,
      r.paystack_transaction_id is null
        and r.method in ('bank_transfer', 'foreign_transfer') as transfer
    from receipts r ${paystackJoin(sql`r`, sql`t`)}
    where r.organization_id = ${org} and r.id = ${i.receiptId} and r.kind = 'receipt'
      and r.status <> 'reversed'`)
  const n = r.rows[0]
  if (!n || !(n.paystack || n.transfer)) return null
  const other = await pairFor(tx, org, n, i.closedNoticeId ?? null)
  if (!other) return null
  const made = await tx.execute<{ id: string }>(sql`insert into paid_twice_checks
      (organization_id, entity_id, subscription_id, currency, amount, first_receipt_id,
       second_receipt_id, transfer_notice_id)
    values (${org}, ${n.entity_id}, ${n.subscription_id}, ${n.currency}, ${n.amount}::numeric,
      ${other.first}, ${other.second}, ${other.notice})
    on conflict do nothing
    returning id`)
  const id = made.rows[0]?.id
  if (!id) return null
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.paid_twice.raised',
    actor: i.actor,
    target: { type: PAID_TWICE_TARGET, id, label: moneyText(n.amount, n.currency) },
    after: { status: 'open' },
    metadata: {
      entityId: n.entity_id,
      subscriptionId: n.subscription_id,
      amount: n.amount,
      currency: n.currency,
      firstReceiptId: other.first,
      secondReceiptId: other.second,
      transferNoticeId: other.notice,
    },
  })
  return id
}

type Pair = { first: string; second: string | null; notice: string | null }

async function pairFor(
  tx: DbOrTx,
  org: string,
  n: New,
  closedNoticeId: string | null,
): Promise<Pair | null> {
  const other = n.paystack
    ? sql`o.paystack_transaction_id is null and o.method in ('bank_transfer', 'foreign_transfer')`
    : sql`o.paystack_transaction_id is not null and not exists (select 1 from paid_twice_checks c
        where c.organization_id = o.organization_id and c.first_receipt_id = o.id
          and c.transfer_notice_id = ${closedNoticeId}::uuid)`
  const receipt = await nearest(tx, org, n, other)
  if (receipt) return { first: receipt, second: n.id, notice: null }
  if (!n.paystack) return null
  const w = await tx.execute<{ id: string }>(sql`select id from transfer_notices
    where organization_id = ${org} and subscription_id = ${n.subscription_id}
      and status = 'waiting' and amount = ${n.amount}::numeric
    order by created_at, id limit 1`)
  const notice = w.rows[0]?.id
  return notice ? { first: n.id, second: null, notice } : null
}

/** The day the money arrived: Paystack's paid-at day for its receipts, else the receipt's. */
export const moneyDay = (r: SQL, t: SQL) => sql`coalesce(${t}.received_on, ${r}.received_on)`

export const paystackJoin = (r: SQL, t: SQL) => sql`left join paystack_transactions ${t}
  on ${t}.organization_id = ${r}.organization_id and ${t}.id = ${r}.paystack_transaction_id`

async function nearest(tx: DbOrTx, org: string, n: New, other: SQL): Promise<string | null> {
  const gap = sql`abs(${moneyDay(sql`o`, sql`ot`)} - ${n.received_on}::date)`
  const r = await tx.execute<{ id: string }>(sql`select o.id from receipts o
    ${paystackJoin(sql`o`, sql`ot`)}
    where o.organization_id = ${org} and o.subscription_id = ${n.subscription_id}
      and o.id <> ${n.id} and o.kind = 'receipt' and o.status <> 'reversed'
      and o.amount = ${n.amount}::numeric and ${gap} <= ${PAID_TWICE_DAYS} and ${other}
    order by ${gap}, o.created_at desc, o.id desc limit 1`)
  return r.rows[0]?.id ?? null
}
