import {
  ASK_ANSWER_KINDS,
  ASK_FAILURES,
  ASK_MAX_QUESTIONS,
  ASK_OUTCOMES,
  ASK_QUESTION_MAX,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { members } from './access'
import { organizations } from './organization'

// Ask (decision 0069, plan ask-brick-1 §3). Personal to the member and organization-scoped, not
// entity-owned. Metering, not a change: no audit rows. The question text and the stored answer
// are erased after 90 days (question_erased_at); outcome, model, tokens and timing stay.

export const askOutcome = pgEnum('ask_outcome', ASK_OUTCOMES)
export const askAnswerKind = pgEnum('ask_answer_kind', ASK_ANSWER_KINDS)
export const askFailure = pgEnum('ask_failure', ASK_FAILURES)

export const askConversations = pgTable(
  'ask_conversations',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    memberId: uuid().notNull(),
    questionCount: smallint().notNull().default(0),
    lastAskedAt: timestamptz().defaultNow().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('ask_conversations_org_id_unique').on(t.organizationId, t.id),
    // Lets a question carry its conversation's member, so the two can't disagree.
    unique('ask_conversations_org_id_member_unique').on(t.organizationId, t.id, t.memberId),
    foreignKey({
      name: 'ask_conversations_member_fk',
      columns: [t.organizationId, t.memberId],
      foreignColumns: [members.organizationId, members.id],
    }),
    // The member's latest conversation (the panel opens on it).
    index('ask_conversations_member_latest_idx').on(
      t.organizationId,
      t.memberId,
      t.lastAskedAt.desc(),
    ),
    check(
      'ask_conversations_question_count_range',
      sql`${t.questionCount} between 0 and ${sql.raw(String(ASK_MAX_QUESTIONS))}`,
    ),
  ],
)

export const askQuestions = pgTable(
  'ask_questions',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    conversationId: uuid().notNull(),
    memberId: uuid().notNull(),
    /**
     * 1, 2, … in the conversation; null once failed, so a failure frees its slot (failed
     * questions don't count). Turns are shown in `created_at` order.
     */
    position: smallint(),
    /** Null only once erased (90 days). */
    question: text(),
    questionErasedAt: timestamptz(),
    /** The stored reply minus hrefs (`askStoredReply`); null in progress, failed or erased. */
    answer: jsonb(),
    pageKey: text().notNull(),
    kind: askAnswerKind(),
    /** Null while the answer is being worked out (a reservation). */
    outcome: askOutcome(),
    failure: askFailure(),
    model: text(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    rounds: smallint().notNull().default(0),
    toolCalls: smallint().notNull().default(0),
    durationMs: integer(),
    answeredAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('ask_questions_org_id_unique').on(t.organizationId, t.id),
    unique('ask_questions_conversation_position_unique').on(t.conversationId, t.position),
    foreignKey({
      name: 'ask_questions_conversation_fk',
      columns: [t.organizationId, t.conversationId, t.memberId],
      foreignColumns: [
        askConversations.organizationId,
        askConversations.id,
        askConversations.memberId,
      ],
    }),
    foreignKey({
      name: 'ask_questions_member_fk',
      columns: [t.organizationId, t.memberId],
      foreignColumns: [members.organizationId, members.id],
    }),
    index('ask_questions_member_idx').on(t.organizationId, t.memberId),
    // The daily count per organization (counted since Lagos midnight).
    index('ask_questions_org_created_idx').on(t.organizationId, t.createdAt),
    // The sweep's stale reservations: only rows still without an outcome.
    index('ask_questions_in_progress_created_idx').on(t.createdAt).where(sql`${t.outcome} is null`),
    // The 90-day sweep reads only rows it hasn't erased yet.
    index('ask_questions_unerased_created_idx')
      .on(t.createdAt)
      .where(sql`${t.questionErasedAt} is null`),
    // Positions continue from the highest one held, so they stay above zero; the conversation's
    // question_count (0–10) is what caps it.
    check('ask_questions_position_positive', sql`${t.position} is null or ${t.position} >= 1`),
    check(
      'ask_questions_failed_frees_position',
      sql`(${t.outcome} is not distinct from 'failed') = (${t.position} is null)`,
    ),
    check(
      'ask_questions_question_length',
      sql`${t.question} is null or char_length(${t.question}) between 1 and ${sql.raw(String(ASK_QUESTION_MAX))}`,
    ),
    check(
      'ask_questions_question_or_erased',
      sql`${t.question} is not null or ${t.questionErasedAt} is not null`,
    ),
    check(
      'ask_questions_failed_has_failure',
      sql`(${t.outcome} is not distinct from 'failed') = (${t.failure} is not null)`,
    ),
    // Answered and unclear are answers; cannot_change, not_available and no_help are refusals.
    check(
      'ask_questions_kind_matches_outcome',
      sql`case
        when ${t.outcome} = 'answered' then ${t.kind} in ('answered', 'unclear')
        when ${t.outcome} = 'refused' then ${t.kind} in ('cannot_change', 'not_available', 'no_help')
        else ${t.kind} is null
      end`,
    ),
    check(
      'ask_questions_metering_non_negative',
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.cacheReadTokens} >= 0
        and ${t.cacheWriteTokens} >= 0 and ${t.rounds} >= 0 and ${t.toolCalls} >= 0
        and (${t.durationMs} is null or ${t.durationMs} >= 0)`,
    ),
  ],
)
