import { ASK_COPY } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { askConversations, askQuestions } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  type AskQuestionSeed,
  contextFor,
  createAskConversation,
  createMember,
  createOrganization,
  setOverride,
  type TestOrg,
} from '@/test/factories'
import { askQuestion } from './ask.service'
import type { AskModel } from './model/model'
import {
  dailyQuestionLimit,
  failQuestion,
  finishQuestion,
  historyOf,
  lagosDayStart,
  latestConversation,
  reserveQuestion,
} from './store'

// Plan ask-brick-1 §2: the daily limit per organization and Lagos day, what counts, the
// 10-question conversation, and each member seeing only their own.

// 24 Dec, 23:00 UTC is midnight in Lagos (UTC+1): 25 Dec starts.
const LAGOS_MIDNIGHT = new Date('2026-12-24T23:00:00Z')
const ask = { question: 'How much is overdue in Parkview?', pageKey: 'home' as const }

/** A standard organization (internal ones are unlimited), optionally with a daily limit. */
async function standardOrg(tx: DbOrTx, limit?: number) {
  const org = await createOrganization(tx, { releaseGroup: 'standard' })
  if (limit !== undefined) {
    await setOverride(tx, org, {
      kind: 'limit',
      key: 'ask_questions_per_day',
      limitValue: `${limit}.00`,
    })
  }
  return { org, ctx: await contextFor(tx, org.owner, org) }
}

const seeded = (n: number, q: AskQuestionSeed): AskQuestionSeed[] => Array(n).fill(q)

// Scoped to the organization: the concurrency test commits rows of its own, so an unscoped
// read of the table sees other tests' conversations when files run side by side.
async function conversationsIn(tx: DbOrTx, org: TestOrg) {
  return tx.select().from(askConversations).where(eq(askConversations.organizationId, org.id))
}

async function questionsIn(tx: DbOrTx, org: TestOrg) {
  return tx.select().from(askQuestions).where(eq(askQuestions.organizationId, org.id))
}

describe('Ask store: reserving a question', () => {
  it('starts a conversation, then adds follow-ups to it in order', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const first = await reserveQuestion(ctx, ask, LAGOS_MIDNIGHT)
      if (first.kind !== 'reserved') throw new Error(first.kind)
      expect(first).toMatchObject({ position: 1, full: false })
      const next = await reserveQuestion(
        ctx,
        { ...ask, conversationId: first.conversationId },
        LAGOS_MIDNIGHT,
      )
      expect(next).toMatchObject({
        kind: 'reserved',
        position: 2,
        conversationId: first.conversationId,
      })
      const stored = await questionsIn(tx, org)
      expect(stored.map((q) => [q.position, q.outcome, q.question])).toEqual([
        [1, null, ask.question],
        [2, null, ask.question],
      ])
    }))

  it('answers the 41st question of the Lagos day with the limit, storing nothing', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      await createAskConversation(tx, org, org.ownerMemberId, [
        ...seeded(10, { createdAt: new Date('2026-12-25T08:00:00Z') }),
      ])
      for (let i = 0; i < 3; i++) {
        await createAskConversation(
          tx,
          org,
          org.ownerMemberId,
          seeded(10, {
            outcome: i === 2 ? 'refused' : 'answered',
            createdAt: new Date('2026-12-25T09:00:00Z'),
          }),
        )
      }
      const before = await conversationsIn(tx, org)
      const result = await reserveQuestion(ctx, ask, new Date('2026-12-25T10:00:00Z'))
      expect(result).toEqual({ kind: 'limit_reached', limit: 40, conversationId: null })
      expect(await questionsIn(tx, org)).toHaveLength(40)
      expect(await conversationsIn(tx, org)).toHaveLength(before.length)
    }))

  it('counts from Lagos midnight, 23:00 UTC the day before', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx, 2)
      expect(lagosDayStart(LAGOS_MIDNIGHT)).toEqual(LAGOS_MIDNIGHT)
      expect(lagosDayStart(new Date('2026-12-24T22:59:59Z'))).toEqual(
        new Date('2026-12-23T23:00:00Z'),
      )
      await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: new Date('2026-12-24T22:30:00Z') },
        { createdAt: new Date('2026-12-24T22:40:00Z') },
      ])
      // Still 24 Dec in Lagos: both count.
      expect(await reserveQuestion(ctx, ask, new Date('2026-12-24T22:59:00Z'))).toMatchObject({
        kind: 'limit_reached',
        limit: 2,
      })
      // 25 Dec in Lagos: a new day.
      expect(await reserveQuestion(ctx, ask, LAGOS_MIDNIGHT)).toMatchObject({ kind: 'reserved' })
    }))

  it('doesn’t count failed questions, or reservations left for more than 5 minutes', () =>
    withRollback(async (tx) => {
      // 3 a day: two failures stay under the failure cap, and don't count against the limit.
      const { org, ctx } = await standardOrg(tx, 3)
      const now = new Date('2026-12-25T10:00:00Z')
      await createAskConversation(tx, org, org.ownerMemberId, [
        { outcome: 'failed', createdAt: new Date('2026-12-25T09:00:00Z') },
        { outcome: 'failed', createdAt: new Date('2026-12-25T09:01:00Z') },
        { outcome: null, createdAt: new Date('2026-12-25T09:54:00Z') },
        { outcome: 'answered', createdAt: new Date('2026-12-25T09:30:00Z') },
        { outcome: 'answered', createdAt: new Date('2026-12-25T09:31:00Z') },
      ])
      expect(await reserveQuestion(ctx, ask, now)).toMatchObject({ kind: 'reserved' })
      // The one just reserved is working (within 5 minutes), so it counts: the next is refused.
      expect(await reserveQuestion(ctx, ask, now)).toMatchObject({ kind: 'limit_reached' })
    }))

  it('answers the 11th question in a conversation with conversation_full, storing nothing', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const full = await createAskConversation(tx, org, org.ownerMemberId, seeded(10, {}))
      const result = await reserveQuestion(ctx, { ...ask, conversationId: full.id })
      expect(result).toEqual({ kind: 'conversation_full', conversationId: full.id })
      expect(await questionsIn(tx, org)).toHaveLength(10)
    }))

  it('marks the 10th question as the conversation’s last', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const nine = await createAskConversation(tx, org, org.ownerMemberId, seeded(9, {}))
      const result = await reserveQuestion(ctx, { ...ask, conversationId: nine.id })
      expect(result).toMatchObject({ kind: 'reserved', position: 10, full: true })
    }))

  it('is unlimited for internal organizations, and 40 by default for the rest', () =>
    withRollback(async (tx) => {
      const internal = await createOrganization(tx)
      expect(dailyQuestionLimit((await contextFor(tx, internal.owner, internal)).features)).toBe(
        null,
      )
      const { ctx } = await standardOrg(tx)
      expect(dailyQuestionLimit(ctx.features)).toBe(40)
      const { ctx: raised } = await standardOrg(tx, 60)
      expect(dailyQuestionLimit(raised.features)).toBe(60)
    }))
})

describe('Ask store: each member’s own', () => {
  it('answers not found for another member’s conversation, in the same organization or not', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const colleague = await createMember(tx, org, { role: 'admin' })
      const theirs = await createAskConversation(tx, org, colleague.member.id)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const foreign = await createAskConversation(tx, other, other.ownerMemberId)
      for (const id of [theirs.id, foreign.id]) {
        await expect(reserveQuestion(ctx, { ...ask, conversationId: id })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(historyOf(ctx, id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await latestConversation(ctx)).toBeNull()
    }))

  it('reads the member’s latest conversation and its history, oldest question first', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: new Date('2026-12-20T10:00:00Z') },
      ])
      const recent = await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: new Date('2026-12-24T10:00:00Z'), question: 'First' },
        { outcome: 'failed', question: 'Second' },
      ])
      expect((await latestConversation(ctx))?.id).toBe(recent.id)
      const turns = await historyOf(ctx, recent.id)
      expect(turns.map((t) => [t.position, t.question, t.outcome])).toEqual([
        [1, 'First', 'answered'],
        [null, 'Second', 'failed'],
      ])
      expect(turns[0]?.answer).toMatchObject({ kind: 'answered', answer: 'Answered.' })
    }))
})

describe('Ask store: outcomes', () => {
  it('records a refusal with its kind and metering, once', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const r = await reserveQuestion(ctx, ask)
      if (r.kind !== 'reserved') throw new Error(r.kind)
      const reply = {
        kind: 'cannot_change' as const,
        answer: 'Ask can’t approve.',
        basis: null,
        suggestions: [],
        links: [
          { key: 'approvals' as const, label: 'Approvals', params: {}, search: {}, scope: {} },
        ],
      }
      const metering = { model: 'claude-haiku-5-5', inputTokens: 900, rounds: 1, durationMs: 1200 }
      expect(await finishQuestion(ctx, r.questionId, reply, metering)).toBe(true)
      expect(await failQuestion(ctx, r.questionId, 'timeout')).toBe(false)
      const [row] = await questionsIn(tx, org)
      expect(row).toMatchObject({
        outcome: 'refused',
        kind: 'cannot_change',
        failure: null,
        model: 'claude-haiku-5-5',
        inputTokens: 900,
        answer: reply,
      })
    }))

  it('leaves a question the sweep already failed as failed', () =>
    withRollback(async (tx) => {
      const { ctx } = await standardOrg(tx)
      const r = await reserveQuestion(ctx, ask)
      if (r.kind !== 'reserved') throw new Error(r.kind)
      expect(await failQuestion(ctx, r.questionId, 'timeout')).toBe(true)
      const reply = {
        kind: 'answered' as const,
        answer: 'Late',
        basis: null,
        suggestions: [],
        links: [],
      }
      expect(await finishQuestion(ctx, r.questionId, reply)).toBe(false)
    }))
})

describe('Ask store: failures free their slot and are capped', () => {
  it('frees a failed question’s slot, so 9 answers and a failure leave room for a 10th', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const nine = await createAskConversation(tx, org, org.ownerMemberId, seeded(9, {}))
      const tenth = await reserveQuestion(ctx, { ...ask, conversationId: nine.id })
      if (tenth.kind !== 'reserved') throw new Error(tenth.kind)
      expect(tenth).toMatchObject({ position: 10, full: true })
      expect(await failQuestion(ctx, tenth.questionId, 'api_error')).toBe(true)
      const [conversation] = await conversationsIn(tx, org)
      expect(conversation?.questionCount).toBe(9)
      const retry = await reserveQuestion(ctx, { ...ask, conversationId: nine.id })
      expect(retry).toMatchObject({ kind: 'reserved', position: 10, full: true })
      const full = await reserveQuestion(ctx, { ...ask, conversationId: nine.id })
      expect(full).toEqual({ kind: 'conversation_full', conversationId: nine.id })
    }))

  it('never reuses the position of a question still being answered', () =>
    withRollback(async (tx) => {
      const { ctx } = await standardOrg(tx)
      const first = await reserveQuestion(ctx, ask)
      if (first.kind !== 'reserved') throw new Error(first.kind)
      const second = await reserveQuestion(ctx, { ...ask, conversationId: first.conversationId })
      if (second.kind !== 'reserved') throw new Error(second.kind)
      await failQuestion(ctx, first.questionId, 'timeout')
      // One slot held (the second, still answering): the next goes after it, not into 1 or 2.
      const third = await reserveQuestion(ctx, { ...ask, conversationId: first.conversationId })
      expect(third).toMatchObject({ kind: 'reserved', position: 3, full: false })
    }))

  it('keeps turns in the order asked, a failed one without a position', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx)
      const c = await createAskConversation(tx, org, org.ownerMemberId, [
        { question: 'First', createdAt: new Date('2026-12-25T09:00:00Z') },
        { question: 'Second', outcome: 'failed', createdAt: new Date('2026-12-25T09:01:00Z') },
        { question: 'Third', createdAt: new Date('2026-12-25T09:02:00Z') },
      ])
      const turns = await historyOf(ctx, c.id)
      expect(turns.map((t) => [t.question, t.position, t.outcome])).toEqual([
        ['First', 1, 'answered'],
        ['Second', null, 'failed'],
        ['Third', 2, 'answered'],
      ])
    }))

  it('answers try again, storing nothing, once today’s failures reach the daily number', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx, 2)
      await createAskConversation(tx, org, org.ownerMemberId, [
        { outcome: 'failed', createdAt: new Date('2026-12-25T09:00:00Z') },
        { outcome: 'failed', createdAt: new Date('2026-12-25T09:05:00Z') },
      ])
      const now = new Date('2026-12-25T10:00:00Z')
      expect(await reserveQuestion(ctx, ask, now)).toEqual({
        kind: 'unavailable',
        conversationId: null,
      })
      expect(await questionsIn(tx, org)).toHaveLength(2)
      // Yesterday's failures (Lagos) don't cap today.
      expect(await reserveQuestion(ctx, ask, new Date('2026-12-26T10:00:00Z'))).toMatchObject({
        kind: 'reserved',
      })
    }))

  it('makes no model call on the capped path, replying with the try-again copy', () =>
    withRollback(async (tx) => {
      const { org, ctx } = await standardOrg(tx, 1)
      await createAskConversation(tx, org, org.ownerMemberId, [
        { outcome: 'failed', createdAt: new Date('2026-12-25T09:00:00Z') },
      ])
      let calls = 0
      const model: AskModel = {
        id: 'counting',
        round: async () => {
          calls += 1
          throw new Error('the capped path must not call the model')
        },
      }
      const out = await askQuestion(
        ctx,
        { question: ask.question, page: { key: 'home' } },
        { model, now: () => new Date('2026-12-25T10:00:00Z') },
      )
      expect(calls).toBe(0)
      expect(out.turn).toMatchObject({
        id: null,
        reply: { kind: 'unavailable', answer: ASK_COPY.unavailable },
      })
    }))
})
