import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import type { Storage } from '@/storage'
import { deliverAll } from './events'

// Paystack receipts a crash left undelivered (Finance slice 12 plan §2 rule 8): the settle (or,
// slice 13, Match and issue receipt) commits, then the PDF and email go after; if the process died in between, the sweep finds the
// receipt with no PDF from the last 24 hours and delivers it. A receipt the follow-up is
// delivering at the same moment is drawn once (storedFile keeps the first file under the row's
// lock) and emailed at most once more (deliverReceipt sends when asked; the window is seconds).
// Older ones are left: a person can email a receipt again from its page.

/** Created long enough ago that its own follow-up has had its turn. */
const SETTLED_SECONDS = 60

export async function deliverMissed(
  deps: { db: DbOrTx; mailer: Mailer; storage: Storage },
  options: { limit?: number; olderThanSeconds?: number } = {},
): Promise<number> {
  const settled = sql`make_interval(secs => ${options.olderThanSeconds ?? SETTLED_SECONDS})`
  // From the day's Paystack transactions and the day's matches from the queue (few), not a scan
  // of every receipt. A receipt matched from Unmatched money in (slice 13) is delivered after its
  // match commits the same way, so one a crash missed is found from its row's resolved_at.
  const result = await deps.db.execute<{ id: string; organization_id: string }>(sql`
    select id, organization_id from (
      select r.id, r.organization_id, t.verified_at as at, r.number from paystack_transactions t
      join receipts r on r.organization_id = t.organization_id and r.paystack_transaction_id = t.id
      where t.outcome = 'receipted' and t.verified_at > now() - interval '24 hours'
        and t.verified_at <= now() - ${settled}
        and r.pdf_file_id is null and r.status = 'recorded'
      union
      select r.id, r.organization_id, u.resolved_at as at, r.number from unmatched_money u
      join receipts r on r.organization_id = u.organization_id and r.id = u.resolved_receipt_id
      where u.status = 'resolved' and u.resolved_at > now() - interval '24 hours'
        and u.resolved_at <= now() - ${settled}
        and r.pdf_file_id is null and r.status = 'recorded') due
    order by at, number
    limit ${options.limit ?? 100}`)
  for (const r of result.rows) await deliverAll(deps, r.organization_id, [r.id])
  return result.rows.length
}
