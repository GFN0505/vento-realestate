import { eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { askConversations, askQuestions } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createAskConversation, createOrganization } from '@/test/factories'
import { sweepAsk } from './sweep'

// The daily sweep (plan ask-brick-1 §2, owner decision 3): text erased on day 90, not 89, with
// the metering kept; reservations left 5 minutes without an outcome fail.

const NOW = new Date('2027-03-24T10:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

const rowsOf = (tx: DbOrTx, ids: string[]) =>
  tx.select().from(askQuestions).where(inArray(askQuestions.id, ids))

describe('Ask sweep', () => {
  it('erases question and answer on day 90, not 89, and keeps outcome and metering', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const old = await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: daysAgo(90) },
      ])
      const recent = await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: daysAgo(89) },
      ])
      const [oldId = '', recentId = ''] = [...old.questionIds, ...recent.questionIds]
      await tx
        .update(askQuestions)
        .set({ model: 'claude-haiku-5-5', inputTokens: 1200, durationMs: 2300 })
        .where(eq(askQuestions.id, oldId))
      const counts = await sweepAsk(tx, NOW)
      expect(counts.erased).toBeGreaterThanOrEqual(1)
      const [erased] = await rowsOf(tx, [oldId])
      expect(erased).toMatchObject({
        question: null,
        answer: null,
        questionErasedAt: NOW,
        outcome: 'answered',
        kind: 'answered',
        model: 'claude-haiku-5-5',
        inputTokens: 1200,
        durationMs: 2300,
      })
      const [kept] = await rowsOf(tx, [recentId])
      expect(kept?.question).not.toBeNull()
      expect(kept?.questionErasedAt).toBeNull()
    }))

  it('fails reservations without an outcome after 5 minutes, freeing their slot', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const c = await createAskConversation(tx, org, org.ownerMemberId, [
        { outcome: null, createdAt: new Date(NOW.getTime() - 6 * 60_000) },
        { outcome: null, createdAt: new Date(NOW.getTime() - 60_000) },
      ])
      const [staleId = '', workingId = ''] = c.questionIds
      await sweepAsk(tx, NOW)
      const [stale] = await rowsOf(tx, [staleId])
      expect(stale).toMatchObject({ outcome: 'failed', failure: 'timeout', position: null })
      const [working] = await rowsOf(tx, [workingId])
      expect(working).toMatchObject({ outcome: null, failure: null, position: 2 })
      const [conversation] = await tx
        .select({ questionCount: askConversations.questionCount })
        .from(askConversations)
        .where(eq(askConversations.id, c.id))
      expect(conversation?.questionCount).toBe(1)
    }))

  it('runs again without changing an erased question', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const c = await createAskConversation(tx, org, org.ownerMemberId, [
        { createdAt: daysAgo(120) },
      ])
      await sweepAsk(tx, NOW)
      await sweepAsk(tx, new Date(NOW.getTime() + 86_400_000))
      const [row] = await rowsOf(tx, c.questionIds)
      expect(row?.questionErasedAt).toEqual(NOW)
    }))
})
