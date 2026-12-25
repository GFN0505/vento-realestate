import {
  ASK_DEFAULT_DAILY_QUESTIONS,
  ASK_MAX_QUESTIONS,
  type AskAnswerKind,
  type AskFailure,
  type AskOutcome,
  type AskPageKey,
  type AskStoredReply,
  askStoredReply,
  Decimal,
  lagosTodayIso,
  outcomeOfKind,
} from '@vento/shared'
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, max, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { askConversations, askQuestions } from '@/db/schema'
import { notFound } from '@/lib/errors'
import type { OrganizationAvailability } from '@/platform/availability'

// Ask's storage (plan ask-brick-1 §2–§3): reserving a question against the daily limit, recording
// its outcome, and reading the member's own conversations back. Every read and write is the
// member's own, in the organization from the auth context; another member's conversation is
// NOT_FOUND. Metering, not a change, so nothing here writes the audit trail.

/** A reservation with no outcome after this long was lost to a crash: the sweep fails it. */
export const STALE_RESERVATION_MS = 5 * 60_000

type StoreContext = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** Lagos midnight (UTC+1, no daylight saving) at the start of `now`'s Lagos day, as an instant. */
export function lagosDayStart(now: Date): Date {
  return new Date(`${lagosTodayIso(now)}T00:00:00+01:00`)
}

/**
 * Questions a day for the organization: null = unlimited (internal organizations). A plan or
 * override sets a number; none means the product default of 40 (decision 0069).
 */
export function dailyQuestionLimit(
  features: Pick<OrganizationAvailability, 'internal' | 'limit'>,
): number | null {
  if (features.internal) return null
  const value = features.limit('ask_questions_per_day')
  if (value === null) return ASK_DEFAULT_DAILY_QUESTIONS
  return new Decimal(value).floor().toNumber()
}

export type ReserveInput = {
  question: string
  /** Absent starts a new conversation (created only once the question is reserved). */
  conversationId?: string
  pageKey: AskPageKey
}

export type Reservation =
  | {
      kind: 'reserved'
      questionId: string
      conversationId: string
      position: number
      askedAt: Date
      /** This was the conversation's last question. */
      full: boolean
    }
  /** Nothing stored and no model call. `conversationId` is the one asked into, if any. */
  | { kind: 'limit_reached'; limit: number; conversationId: string | null }
  /**
   * Today's failed questions reached the daily limit too: failures don't count, but they still
   * cost, so past the same number Ask answers try again without calling the model. Nothing stored.
   */
  | { kind: 'unavailable'; conversationId: string | null }
  | { kind: 'conversation_full'; conversationId: string }

/** Counted today: answered, refused, or reserved within the last 5 minutes (still working). */
function countedSince(organizationId: string, dayStart: Date, now: Date) {
  return and(
    eq(askQuestions.organizationId, organizationId),
    gte(askQuestions.createdAt, dayStart),
    or(
      inArray(askQuestions.outcome, ['answered', 'refused']),
      and(
        isNull(askQuestions.outcome),
        gt(askQuestions.createdAt, new Date(now.getTime() - STALE_RESERVATION_MS)),
      ),
    ),
  )
}

/** Failed today, for the cap on failures (same daily number as the limit). */
function failedSince(organizationId: string, dayStart: Date) {
  return and(
    eq(askQuestions.organizationId, organizationId),
    gte(askQuestions.createdAt, dayStart),
    eq(askQuestions.outcome, 'failed'),
  )
}

/**
 * Reserves the next question, in one transaction. The conversation row is locked first (its
 * position), then the organization's daily count under an advisory lock, so two questions at
 * the 40th can't both pass. Limit and full conversation store nothing.
 */
export async function reserveQuestion(
  ctx: StoreContext,
  input: ReserveInput,
  now: Date = new Date(),
): Promise<Reservation> {
  return ctx.db.transaction(async (tx) => {
    let existing: { id: string; questionCount: number } | null = null
    if (input.conversationId) {
      const [row] = await tx
        .select({ id: askConversations.id, questionCount: askConversations.questionCount })
        .from(askConversations)
        .where(
          and(
            eq(askConversations.id, input.conversationId),
            eq(askConversations.organizationId, ctx.organizationId),
            eq(askConversations.memberId, ctx.member.id),
          ),
        )
        .for('update')
      if (!row) throw notFound()
      if (row.questionCount >= ASK_MAX_QUESTIONS) {
        return { kind: 'conversation_full', conversationId: row.id }
      }
      existing = row
    }

    const limit = dailyQuestionLimit(ctx.features)
    if (limit !== null) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`ask-day:${ctx.organizationId}`}::text, 0))`,
      )
      const [used] = await tx
        .select({ n: count() })
        .from(askQuestions)
        .where(countedSince(ctx.organizationId, lagosDayStart(now), now))
      if ((used?.n ?? 0) >= limit) {
        return { kind: 'limit_reached', limit, conversationId: existing?.id ?? null }
      }
      const [failed] = await tx
        .select({ n: count() })
        .from(askQuestions)
        .where(failedSince(ctx.organizationId, lagosDayStart(now)))
      if ((failed?.n ?? 0) >= limit) {
        return { kind: 'unavailable', conversationId: existing?.id ?? null }
      }
    }

    // After the highest position held (a failure frees its slot but a later question may still
    // be answering), so a new one never collides with it. question_count is what caps it.
    const questionCount = (existing?.questionCount ?? 0) + 1
    const position = existing ? (await highestPosition(tx, existing.id)) + 1 : 1
    let conversationId: string
    if (existing) {
      await tx
        .update(askConversations)
        .set({ questionCount, lastAskedAt: now, updatedAt: now })
        .where(eq(askConversations.id, existing.id))
      conversationId = existing.id
    } else {
      const [created] = await tx
        .insert(askConversations)
        .values({
          organizationId: ctx.organizationId,
          memberId: ctx.member.id,
          questionCount,
          lastAskedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: askConversations.id })
      if (!created) throw new Error('ask conversation insert returned nothing')
      conversationId = created.id
    }
    const [question] = await tx
      .insert(askQuestions)
      .values({
        organizationId: ctx.organizationId,
        conversationId,
        memberId: ctx.member.id,
        position,
        question: input.question,
        pageKey: input.pageKey,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: askQuestions.id })
    if (!question) throw new Error('ask question insert returned nothing')
    return {
      kind: 'reserved',
      questionId: question.id,
      conversationId,
      position,
      askedAt: now,
      full: questionCount >= ASK_MAX_QUESTIONS,
    }
  })
}

async function highestPosition(tx: DbOrTx, conversationId: string): Promise<number> {
  const [row] = await tx
    .select({ n: max(askQuestions.position) })
    .from(askQuestions)
    .where(eq(askQuestions.conversationId, conversationId))
  return row?.n ?? 0
}

/** What a question cost and how long it took; zeros when the model was never reached. */
export type AskMetering = {
  model: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  rounds: number
  toolCalls: number
  durationMs: number | null
}

const NO_METERING: AskMetering = {
  model: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  rounds: 0,
  toolCalls: 0,
  durationMs: null,
}

/** Only the member's own question that is still in progress (the sweep may have failed it). */
function inProgress(ctx: StoreContext, questionId: string) {
  return and(
    eq(askQuestions.id, questionId),
    eq(askQuestions.organizationId, ctx.organizationId),
    eq(askQuestions.memberId, ctx.member.id),
    isNull(askQuestions.outcome),
  )
}

/**
 * Records the answer (answered or refused, from its kind). One conditional update, so a
 * question already failed by the sweep stays failed. False when nothing was in progress.
 */
export async function finishQuestion(
  ctx: StoreContext,
  questionId: string,
  reply: AskStoredReply,
  metering: Partial<AskMetering> = {},
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await ctx.db
    .update(askQuestions)
    .set({
      ...NO_METERING,
      ...metering,
      kind: reply.kind,
      outcome: outcomeOfKind(reply.kind),
      answer: reply,
      answeredAt: now,
      updatedAt: now,
    })
    .where(inProgress(ctx, questionId))
    .returning({ id: askQuestions.id })
  return rows.length > 0
}

/**
 * Records a failure: it doesn't count against the day, and frees its slot in the conversation
 * (position cleared, question_count down one) in one transaction. False when nothing was in
 * progress.
 */
export async function failQuestion(
  ctx: StoreContext,
  questionId: string,
  failure: AskFailure,
  metering: Partial<AskMetering> = {},
  now: Date = new Date(),
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .update(askQuestions)
      .set({
        ...NO_METERING,
        ...metering,
        outcome: 'failed',
        failure,
        position: null,
        updatedAt: now,
      })
      .where(inProgress(ctx, questionId))
      .returning({ conversationId: askQuestions.conversationId })
    if (!row) return false
    await tx
      .update(askConversations)
      .set({ questionCount: sql`${askConversations.questionCount} - 1`, updatedAt: now })
      .where(
        and(
          eq(askConversations.id, row.conversationId),
          eq(askConversations.organizationId, ctx.organizationId),
        ),
      )
    return true
  })
}

export type StoredTurn = {
  id: string
  /** null once failed (the slot is freed). */
  position: number | null
  askedAt: Date
  /** null once erased. */
  question: string | null
  /** null in progress, failed or erased (or stored in a shape this release can't read). */
  answer: AskStoredReply | null
  kind: AskAnswerKind | null
  outcome: AskOutcome | null
  erased: boolean
}

/** The member's own conversation, oldest question first (by when asked). NOT_FOUND for anyone else's. */
export async function historyOf(ctx: StoreContext, conversationId: string): Promise<StoredTurn[]> {
  const [conversation] = await ctx.db
    .select({ id: askConversations.id })
    .from(askConversations)
    .where(
      and(
        eq(askConversations.id, conversationId),
        eq(askConversations.organizationId, ctx.organizationId),
        eq(askConversations.memberId, ctx.member.id),
      ),
    )
  if (!conversation) throw notFound()
  const rows = await ctx.db
    .select({
      id: askQuestions.id,
      position: askQuestions.position,
      askedAt: askQuestions.createdAt,
      question: askQuestions.question,
      answer: askQuestions.answer,
      kind: askQuestions.kind,
      outcome: askQuestions.outcome,
      erasedAt: askQuestions.questionErasedAt,
    })
    .from(askQuestions)
    .where(
      and(
        eq(askQuestions.organizationId, ctx.organizationId),
        eq(askQuestions.conversationId, conversation.id),
        eq(askQuestions.memberId, ctx.member.id),
      ),
    )
    .orderBy(asc(askQuestions.createdAt), asc(askQuestions.id))
  return rows.map(({ erasedAt, answer, ...row }) => {
    const parsed = answer === null ? null : askStoredReply.safeParse(answer)
    return { ...row, answer: parsed?.success ? parsed.data : null, erased: erasedAt !== null }
  })
}

export type ConversationRef = { id: string; questionCount: number; lastAskedAt: Date }

/** The member's most recently used conversation, or null. */
export async function latestConversation(ctx: StoreContext): Promise<ConversationRef | null> {
  const [row] = await ctx.db
    .select({
      id: askConversations.id,
      questionCount: askConversations.questionCount,
      lastAskedAt: askConversations.lastAskedAt,
    })
    .from(askConversations)
    .where(
      and(
        eq(askConversations.organizationId, ctx.organizationId),
        eq(askConversations.memberId, ctx.member.id),
      ),
    )
    .orderBy(desc(askConversations.lastAskedAt), desc(askConversations.id))
    .limit(1)
  return row ?? null
}

/** The member's own conversation by id, or NOT_FOUND. */
export async function conversationOf(
  ctx: StoreContext,
  conversationId: string,
): Promise<ConversationRef> {
  const [row] = await ctx.db
    .select({
      id: askConversations.id,
      questionCount: askConversations.questionCount,
      lastAskedAt: askConversations.lastAskedAt,
    })
    .from(askConversations)
    .where(
      and(
        eq(askConversations.id, conversationId),
        eq(askConversations.organizationId, ctx.organizationId),
        eq(askConversations.memberId, ctx.member.id),
      ),
    )
  if (!row) throw notFound()
  return row
}
