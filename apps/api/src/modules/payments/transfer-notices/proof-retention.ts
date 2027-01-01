import { type Currency, moneyText, PROOF_KEPT_DAYS, PROOF_WAITING_KEPT_DAYS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { releaseReviewFiles } from '@/modules/files/files.records'
import { NOTICE_TARGET } from './receipt-notice'

// The buyer's bank receipt goes 90 days after its notice is closed (plan §4): the receipt is the
// record, not the file. Part of the daily `files sweep` run, before the files pass: each notice in
// its own short transaction lets go of its file (re-checked under the row's lock, so a notice a
// reversal has just reopened keeps it) and releases the file, which the same run then removes
// from `review/`, object then row. Across organizations, as housekeeping; audited as System with
// ids only. A notice closed less than 90 days ago keeps its file, and so does one still waiting,
// until 180 days after it was made (security review S-L3: nobody checked it; the file goes too).
// A notice whose file isn't released (review R4) rolls back and is logged, so nothing says a file
// was deleted that wasn't.

const BATCH = 200
const FIRST_ID = '00000000-0000-0000-0000-000000000000'
const DAY_MS = 864e5

type Due = {
  organization_id: string
  id: string
  file_id: string
  entity_id: string
  subscription_id: string
  amount: string
  currency: Currency
}

type Cutoffs = { closed: string; waiting: string }

/** Which notices' files are due: closed over 90 days ago, or waiting over 180 days. */
const due = (c: Cutoffs) => sql`file_id is not null and (
  (status <> 'waiting' and closed_at < ${c.closed}::timestamptz)
  or (status = 'waiting' and created_at < ${c.waiting}::timestamptz))`

export async function deleteOldProofs(db: DbOrTx, now: Date, batch = BATCH): Promise<number> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString()
  const cutoff = { closed: daysAgo(PROOF_KEPT_DAYS), waiting: daysAgo(PROOF_WAITING_KEPT_DAYS) }
  let deleted = 0
  let after = FIRST_ID
  for (;;) {
    const r = await db.execute<Due>(sql`select organization_id, id, file_id, entity_id,
        subscription_id, amount::text as amount, currency
      from transfer_notices
      where ${due(cutoff)} and id > ${after}::uuid
      order by id limit ${batch}`)
    for (const n of r.rows) {
      const done = await deleteOne(db, n, cutoff).catch((error: unknown) => {
        logger.warn('transfer_proof_delete_failed', {
          noticeId: n.id,
          error: error instanceof Error ? error.name : 'unknown',
        })
        return false
      })
      if (done) deleted += 1
    }
    const last = r.rows.at(-1)
    if (!last || r.rows.length < batch) return deleted
    after = last.id
  }
}

async function deleteOne(db: DbOrTx, n: Due, cutoff: Cutoffs): Promise<boolean> {
  return db.transaction(async (tx) => {
    const cleared = await tx.execute<{ id: string }>(sql`update transfer_notices
      set file_id = null, updated_at = now()
      where organization_id = ${n.organization_id} and id = ${n.id} and file_id = ${n.file_id}
        and ${due(cutoff)}
      returning id`)
    if (cleared.rows.length === 0) return false
    const released = await releaseReviewFiles(tx, n.organization_id, [n.file_id])
    if (released !== 1) throw new Error('the bank receipt was not released')
    await recordAudit(tx, {
      organizationId: n.organization_id,
      action: 'finance.transfer_notice.proof_deleted',
      actor: SYSTEM_ACTOR,
      target: { type: NOTICE_TARGET, id: n.id, label: moneyText(n.amount, n.currency) },
      metadata: { entityId: n.entity_id, subscriptionId: n.subscription_id, fileId: n.file_id },
    })
    return true
  })
}
