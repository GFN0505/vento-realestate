import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Tests move a company's lock the only way the database allows (decision 0075, 0103's
// books_settings_lock_moves): a `period_locks` row with the dates before and after, then the date,
// in the same transaction. No checklist, no audit, no rules about which months may be locked: the
// close services' own tests cover those. The span starts the day after the old lock (or the start).

type Org = { id: string; owner: { id: string } }

async function current(db: DbOrTx, organizationId: string, entityId: string) {
  const result = await db.execute<{ locked: string | null; start: string | null }>(sql`
    select locked_through::text as locked, ledger_start_on::text as start from books_settings
    where organization_id = ${organizationId} and entity_id = ${entityId} for update`)
  const row = result.rows[0]
  if (!row) throw new Error('lock-books: the company has no books row')
  return row
}

/** Locks the company's books through `through` (a month-end after the start and the old lock). */
export async function lockBooksForTest(
  db: DbOrTx,
  org: Org,
  entityId: string,
  through: string,
): Promise<void> {
  const { locked, start } = await current(db, org.id, entityId)
  const after = locked ?? start
  const from = after && after < through ? addDays(after, 1) : `${through.slice(0, 8)}01`
  await db.execute(sql`
    insert into period_locks (organization_id, entity_id, kind, span_from, span_to,
      previous_through, through, by_user_id)
    values (${org.id}, ${entityId}, 'locked', ${from}, ${through}, ${locked}, ${through},
      ${org.owner.id})`)
  await db.execute(sql`update books_settings set locked_through = ${through}
    where organization_id = ${org.id} and entity_id = ${entityId}`)
}

/**
 * Moves the company's lock back to `through` (null: nothing locked), as a sole owner's reopen
 * would record it.
 */
export async function reopenBooksForTest(
  db: DbOrTx,
  org: Org,
  entityId: string,
  through: string | null,
): Promise<void> {
  const { locked, start } = await current(db, org.id, entityId)
  if (!locked) throw new Error('lock-books: nothing is locked to reopen')
  const after = through ?? start
  const from = after ? addDays(after, 1) : `${locked.slice(0, 8)}01`
  await db.execute(sql`
    insert into period_locks (organization_id, entity_id, kind, span_from, span_to,
      previous_through, through, reason, no_approver, by_user_id)
    values (${org.id}, ${entityId}, 'reopened', ${from}, ${locked}, ${locked}, ${through},
      'Reopened by a test', true, ${org.owner.id})`)
  await db.execute(sql`update books_settings set locked_through = ${through}
    where organization_id = ${org.id} and entity_id = ${entityId}`)
}

/** Sets the lock to `through` from whatever it is: a lock forward, a reopen back, or nothing. */
export async function setLockForTest(
  db: DbOrTx,
  org: Org,
  entityId: string,
  through: string | null,
): Promise<void> {
  const { locked } = await current(db, org.id, entityId)
  if (locked === through) return
  if (through && (!locked || through > locked)) {
    await lockBooksForTest(db, org, entityId, through)
  } else {
    await reopenBooksForTest(db, org, entityId, through)
  }
}
