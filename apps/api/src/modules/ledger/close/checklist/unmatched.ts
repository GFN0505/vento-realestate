import {
  CLOSE_CHECK_TITLES,
  Decimal,
  dueDateText,
  paidText,
  UNMATCHED_REASON_LABELS,
  type UnmatchedReason,
  unmatchedOpenText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { queuedOnSql } from '../../sources/receipt-debit'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'

// Unmatched money in at the close (Finance slice 13 plan §2 rule 11, spec item 2; decision 0093):
// the company's rows still open that were queued on or before the span's last day (paid, or put
// back by a receipt's reversal), oldest first,
// with their count, the naira total and up to five rows (day · reason · amount). Done when none
// is open; suspense itself is the `suspense` item's nil balance. A row left for later is still
// open, so it still counts. Rows money in another currency adds to the count, not to the total
// (it posted nothing). The count, total and rows are two reads on unmatched_money_list_idx.
// As Paystack clearing (0064): on the list for any company with a Paystack gateway, whatever
// `finance.paystack` says; the page's link to the queue stays behind the flag (check-row.tsx).

const MAX_ROWS = 5

type Open = { received_on: string; amount: string; currency: string; reason: UnmatchedReason }

async function unmatchedOpen(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  // Counted from the day the money was (last) queued: a reversal's day for money a reversed
  // receipt put back, as its suspense credit is dated (queuedOnSql).
  const where = sql`where u.organization_id = ${scope.organizationId}
    and u.entity_id = ${scope.entityId} and u.status = 'open'
    and ${queuedOnSql('u')} <= ${scope.span.through}`
  const sums = await tx.execute<{ n: number; naira: string }>(sql`
    select count(*)::int as n,
      coalesce(sum(u.amount) filter (where u.currency = 'NGN'), 0)::text as naira
    from unmatched_money u ${where}`)
  const rows = await tx.execute<Open>(sql`
    select u.received_on::text as received_on, u.amount::text as amount, u.currency,
      u.reason::text as reason
    from unmatched_money u ${where}
    order by u.received_on, u.id
    limit ${MAX_ROWS}`)
  const count = sums.rows[0]?.n ?? 0
  const total = new Decimal(sums.rows[0]?.naira ?? '0').toFixed(2)
  return {
    state: count === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.unmatched_open,
    detail: unmatchedOpenText(scope.span.through, count, total),
    count,
    amount: total,
    rows: rows.rows.map((r) => {
      const head = `${dueDateText(r.received_on)} · ${UNMATCHED_REASON_LABELS[r.reason]}`
      const naira = r.currency === 'NGN'
      return {
        label: naira ? head : `${head} · ${paidText(r.amount, r.currency)}`,
        amount: naira ? r.amount : '0.00',
        subscriptionId: null,
      }
    }),
    more: Math.max(0, count - MAX_ROWS),
    link: { kind: 'unmatched', entityId: scope.entityId },
  }
}

/** A company with a Paystack gateway: the only one whose money can be in the queue. */
async function hasGateway(tx: DbOrTx, scope: CheckScope): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from collection_accounts
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}
      and kind = 'gateway' limit 1`)
  return r.rows.length > 0
}

export const UNMATCHED_OPEN_CHECK: CloseCheckDef = {
  key: 'unmatched_open',
  feature: null,
  applies: hasGateway,
  run: unmatchedOpen,
}
