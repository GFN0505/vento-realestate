import { and, isNull, lte, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { askQuestions } from '@/db/schema'
import { STALE_RESERVATION_MS } from './store'

// Ask's daily sweep (plan ask-brick-1 §2, owner decision 3): question text and stored answers are
// erased on day 90, and reservations a crash left without an outcome are failed (so they stop
// counting). Platform-wide. It only writes: it never reads question text out, and returns counts.

export const ASK_KEEP_DAYS = 90
const DAY_MS = 86_400_000

export type AskSweepCounts = { erased: number; failed: number }

export async function sweepAsk(db: DbOrTx, now: Date = new Date()): Promise<AskSweepCounts> {
  const erased = await db
    .update(askQuestions)
    .set({ question: null, answer: null, questionErasedAt: now, updatedAt: now })
    .where(
      and(
        isNull(askQuestions.questionErasedAt),
        lte(askQuestions.createdAt, new Date(now.getTime() - ASK_KEEP_DAYS * DAY_MS)),
      ),
    )
    .returning({ id: askQuestions.id })
  // A reservation with no outcome after 5 minutes: the request died. `timeout` is the nearest
  // failure; it doesn't count against the day, and frees its conversation slot as failQuestion
  // does, in the same statement.
  const stale = new Date(now.getTime() - STALE_RESERVATION_MS)
  const failed = await db.execute<{ n: number }>(sql`
    with failed as (
      update ask_questions
      set outcome = 'failed', failure = 'timeout', position = null, updated_at = ${now}
      where outcome is null and created_at < ${stale}
      returning organization_id, conversation_id
    ),
    freed as (
      update ask_conversations c
      set question_count = c.question_count - f.n, updated_at = ${now}
      from (
        select organization_id, conversation_id, count(*)::int as n
        from failed group by organization_id, conversation_id
      ) f
      where c.organization_id = f.organization_id and c.id = f.conversation_id
      returning c.id
    )
    -- A data-changing CTE runs whether or not it's read; counted here only.
    select (select count(*) from failed)::int as n, (select count(*) from freed)::int as freed
  `)
  return { erased: erased.length, failed: Number(failed.rows[0]?.n ?? 0) }
}
