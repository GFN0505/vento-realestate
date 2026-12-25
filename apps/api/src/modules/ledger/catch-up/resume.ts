import { type BooksRow, catchUpNotStartedMessage } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { type BooksCtx, getBooks } from '../books-settings'
import { startCatchUp } from './run'

// Resuming (Finance slice 3 plan §6): **Try again** on Books settings starts the catch-up in this
// process now (`books.resumeCatchUp`, wired with the books router in PR 3), and `finance catch-up`
// resumes every unfinished one every 15 minutes, stopped ones included, so a fix is picked up
// within 15 minutes with nobody pressing anything.

/**
 * Try again: the company's books row as it is, with the catch-up started behind it. NOT_FOUND
 * outside the viewer's companies; CONFLICT `not_started` before the books start. A finished
 * catch-up starts nothing; a running one is left to its runner (the new one finds it `busy`).
 */
export async function resumeCatchUp(
  ctx: BooksCtx,
  entityId: string,
  start: typeof startCatchUp = startCatchUp,
): Promise<BooksRow> {
  const row = await getBooks(ctx, entityId)
  if (row.state !== 'started')
    throw conflict('not_started', catchUpNotStartedMessage(row.companyName))
  if (row.catchUp && !row.catchUp.finished) void start(ctx.db, ctx.organizationId, entityId)
  return row
}

export type Unfinished = { organizationId: string; entityId: string }

/**
 * Every company whose books started and whose catch-up hasn't finished, across organizations,
 * oldest start first: the cron's work list (a platform job; each run is scoped to its company).
 */
export async function unfinishedCatchUps(db: DbOrTx): Promise<Unfinished[]> {
  const result = await db.execute<{ organization_id: string; entity_id: string }>(sql`
    select organization_id, entity_id from books_settings
    where started_at is not null and catch_up_finished_at is null
    order by started_at, organization_id, entity_id
  `)
  return result.rows.map((r) => ({ organizationId: r.organization_id, entityId: r.entity_id }))
}
