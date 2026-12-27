import { lockInput, reopenInput } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, periodLocks } from '@/db/schema'
import { manualWorld } from '../manual/manual.test-world'
import { lockCompany } from './lock'
import { requestReopen } from './reopen'

// Month locking's test world (Finance slice 6 plan §9): the manual journals' world (Victoria
// Gardens' books started 30 Nov 2026 with the default rules, *Reopen a month* among them; Parkview
// not started; Aisha and Musa in Finance; Olumide the only owner) with Victoria's catch-up
// finished. "Today" is injected: on 10 Feb 2027 December 2026 and January 2027 have ended.

export const TODAY = '2027-02-10'
export const DEC = '2026-12-31'
export const JAN = '2027-01-31'

/** The catch-up done for the company, as its run would leave it. */
export async function finishCatchUp(tx: DbOrTx, organizationId: string, entityId: string) {
  await tx.execute(sql`update books_settings set catch_up_started_at = now(), catch_up_total = 0,
      catch_up_finished_at = now()
    where organization_id = ${organizationId} and entity_id = ${entityId}`)
}

export async function closeWorld(tx: DbOrTx) {
  const w = await manualWorld(tx)
  await finishCatchUp(tx, w.org.id, w.victoria.id)
  return w
}
export type CloseWorld = Awaited<ReturnType<typeof closeWorld>>

/** Locks Victoria through `through` as the person who saw `seen` and no open items. */
export function lockAs(
  ctx: ServiceContext,
  w: CloseWorld,
  through: string,
  more: Record<string, unknown> = {},
  today = TODAY,
) {
  const input = lockInput.parse({
    entityId: w.victoria.id,
    through,
    seenLockedThrough: null,
    seenOpen: 0,
    ...more,
  })
  return lockCompany(ctx, input, today)
}

/** Asks to reopen Victoria from `from`, having seen the lock `seen`. */
export function reopenAs(
  ctx: ServiceContext,
  w: CloseWorld,
  from: string,
  seen: string,
  more: Record<string, unknown> = {},
) {
  const input = reopenInput.parse({
    entityId: w.victoria.id,
    from,
    seenLockedThrough: seen,
    reason: 'Missed bank charges',
    ...more,
  })
  return requestReopen(ctx, input, TODAY)
}

/** Victoria's lock date as stored. */
export async function lockedThrough(tx: DbOrTx, w: CloseWorld, entityId = w.victoria.id) {
  const result = await tx.execute<{ locked: string | null; version: number }>(sql`
    select locked_through::text as locked, version from books_settings
    where organization_id = ${w.org.id} and entity_id = ${entityId}`)
  return result.rows[0] ?? null
}

/** The company's lock events, newest first. */
export const lockEvents = (tx: DbOrTx, w: CloseWorld, entityId = w.victoria.id) =>
  tx
    .select()
    .from(periodLocks)
    .where(and(eq(periodLocks.organizationId, w.org.id), eq(periodLocks.entityId, entityId)))
    .orderBy(desc(periodLocks.createdAt), desc(periodLocks.id))

/** The organization's audit events of `action`, newest first. */
export const auditsOf = (tx: DbOrTx, w: CloseWorld, action: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.action, action)))
    .orderBy(desc(auditEvents.createdAt))
