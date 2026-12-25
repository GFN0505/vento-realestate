import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { auditEvents, ledgerAccounts } from '@/db/schema'
import { startBooks } from '@/test/factories'
import { type PostingWorld, postingWorld, START } from '../posting.test-world'

// The catch-up tests' world (Finance slice 3 plan §9 "Catch-up"): the posting world with the
// books not started, so receipts, reversals, refunds and refund payments recorded now are dated
// after the start and post nothing; `start()` then starts the books as the approval will (covered
// links for everything on or before START), leaving the rest to the catch-up.

export const AFTER = (days: number) => addDays(START, days)

export async function catchUpWorld(tx: DbOrTx) {
  const w = await postingWorld(tx, { started: false })
  await w.reverseRule()
  await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
  const start = () => startBooks(tx, w.org, w.victoria.id, { startOn: START })
  return { ...w, start, ...helpers(w) }
}
export type CatchUpWorld = Awaited<ReturnType<typeof catchUpWorld>>

function helpers(w: PostingWorld) {
  /**
   * A sale subscribed on `day` (receipts can't predate it): offered today, then moved back past
   * the guards, as if Grace had recorded it then.
   */
  const offerOn = async (
    unit: string,
    contactId: string,
    day: string,
    o?: Parameters<PostingWorld['offer']>[2],
  ) => {
    const id = await w.offer(unit, contactId, o)
    // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.execute(sql`update subscriptions set subscribed_on = ${day}
      where organization_id = ${w.org.id} and id = ${id}`)
    await w.tx.execute(sql`set local session_replication_role = origin`)
    return id
  }
  /** Reverses a receipt through the real request and approval (Tunde asks, Aisha approves). */
  const reverse = async (receiptId: string) => {
    const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
      id: receiptId,
      reason: 'wrong_subscription',
      note: 'Wrong buyer',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    await w.client(w.aisha.user).client.approvals.decide({
      requestId: out.requestId,
      decision: 'approve',
    })
  }
  /** The catch-up's columns on Victoria Gardens' books row. */
  const progress = async (db: DbOrTx = w.tx) => {
    const result = await db.execute<{
      total: number | null
      done: number
      through: string | null
      started: boolean
      finished: boolean
      stopped: boolean
      stop: Record<string, string> | null
    }>(sql`select catch_up_total as total, catch_up_done as done,
        catch_up_through::text as through, catch_up_started_at is not null as started,
        catch_up_finished_at is not null as finished, catch_up_stopped_at is not null as stopped,
        catch_up_stop as stop
      from books_settings where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
    return result.rows[0]
  }
  /** The bank account's own ledger account switched off (or on) in Victoria Gardens. */
  const switchBank = async (collectionAccountId: string, on: boolean, db: DbOrTx = w.tx) => {
    const [a] = await db
      .select({ id: ledgerAccounts.id, code: ledgerAccounts.code, name: ledgerAccounts.name })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.organizationId, w.org.id),
          eq(ledgerAccounts.collectionAccountId, collectionAccountId),
        ),
      )
    if (!a) throw new Error('no bank account child')
    await db.execute(sql`update ledger_account_companies
      set switched_off_at = ${on ? null : sql`now()`},
        switched_off_by_user_id = ${on ? null : w.org.owner.id}
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
        and account_id = ${a.id}`)
    return `${a.code} ${a.name}`
  }
  /** The organization's catch-up audit events, oldest first. */
  const catchUpAudits = async (db: DbOrTx = w.tx) =>
    db
      .select({ action: auditEvents.action, actorName: auditEvents.actorName })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, w.org.id),
          sql`${auditEvents.action} in ('finance.books.caught_up', 'finance.books.catch_up_stopped')`,
        ),
      )
      .orderBy(auditEvents.createdAt)
  return { offerOn, reverse, progress, switchBank, catchUpAudits }
}
