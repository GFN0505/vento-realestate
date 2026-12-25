import { ASK_COPY } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { askQuestions } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createAskConversation,
  createMember,
  createOrganization,
  setOverride,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// `ask.ask` and `ask.conversation` through every middleware (plan ask-brick-1 §4–§5). Without
// ANTHROPIC_API_KEY (tests) the service uses the scripted model (model/scripted.ts): its rules
// decide each answer, and "[mock: fail]" makes it fail.

const page = { key: 'home' as const }

describe('ask.ask', () => {
  it('answers through the router with the scripted model, and stores the answer', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      const out = await client.ask.ask({ question: 'How much is overdue?', page })
      expect(out).toMatchObject({
        full: false,
        turn: {
          position: 1,
          question: 'How much is overdue?',
          reply: {
            kind: 'answered',
            basis: null,
            links: [{ key: 'overdue_buyers', href: '/sales/overdue' }],
          },
        },
      })
      const [row] = await tx
        .select()
        .from(askQuestions)
        .where(eq(askQuestions.organizationId, org.id))
      expect(row).toMatchObject({ outcome: 'answered', model: 'scripted', pageKey: 'home' })
    }))

  it('stores a failure as failed and answers try again, so it doesn’t count', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      const out = await client.ask.ask({ question: 'Overdue? [mock: fail]', page })
      expect(out.turn.reply).toMatchObject({
        kind: 'unavailable',
        answer: ASK_COPY.unavailable,
        links: [],
      })
      const [row] = await tx
        .select()
        .from(askQuestions)
        .where(eq(askQuestions.organizationId, org.id))
      expect(row).toMatchObject({ outcome: 'failed', failure: 'api_error' })
    }))

  it('answers the 11th question with the new-conversation reply', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const full = await createAskConversation(tx, org, org.ownerMemberId, Array(10).fill({}))
      const { client } = clientAs(tx, org.owner)
      const out = await client.ask.ask({ question: 'And Lekki?', conversationId: full.id, page })
      expect(out).toEqual({
        conversationId: full.id,
        full: true,
        turn: expect.objectContaining({
          id: null,
          reply: expect.objectContaining({
            kind: 'conversation_full',
            answer: 'Start a new conversation to keep asking.',
          }),
        }),
      })
    }))

  it('answers over the daily limit with the limit reply', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { releaseGroup: 'standard' })
      await setOverride(tx, org, { kind: 'release', key: 'ai.ask', enabled: true })
      await setOverride(tx, org, { kind: 'feature', key: 'ai.ask', enabled: true })
      await setOverride(tx, org, {
        kind: 'limit',
        key: 'ask_questions_per_day',
        limitValue: '1.00',
      })
      await createAskConversation(tx, org, org.ownerMemberId, [{}])
      const { client } = clientAs(tx, org.owner)
      const out = await client.ask.ask({ question: 'Overdue?', page })
      expect(out.turn.reply).toMatchObject({
        kind: 'limit_reached',
        answer: "Your organization has used today's 1 questions. Ask again tomorrow.",
      })
    }))

  it('answers not found for another member’s conversation', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const colleague = await createMember(tx, org, { role: 'admin' })
      const theirs = await createAskConversation(tx, org, colleague.member.id)
      const { client } = clientAs(tx, org.owner)
      await expect(
        client.ask.ask({ question: 'Overdue?', conversationId: theirs.id, page }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(client.ask.conversation({ conversationId: theirs.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('ask.conversation', () => {
  it('opens on the member’s latest conversation, with failed turns as try again', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      expect(await client.ask.conversation({})).toMatchObject({ conversation: null })
      const asked = await client.ask.ask({ question: 'Are we over budget? [mock: fail]', page })
      const out = await client.ask.conversation({})
      expect(out.conversation).toMatchObject({
        id: asked.conversationId,
        full: false,
        turns: [
          {
            // Failed: the slot is freed, so the turn has no position.
            position: null,
            question: 'Are we over budget? [mock: fail]',
            reply: { kind: 'unavailable' },
          },
        ],
      })
      expect(out.examples).toHaveLength(5)
    }))

  it('rebuilds stored links and drops one the member can no longer open', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const pm = await createMember(tx, org, { role: 'project_manager' })
      const c = await createAskConversation(tx, org, pm.member.id)
      const links = [
        { key: 'projects', label: 'Projects', params: {}, search: {} },
        { key: 'buyers_who_owe', label: 'Buyers who owe', params: {}, search: {} },
      ]
      await tx
        .update(askQuestions)
        .set({
          answer: {
            kind: 'answered',
            answer: 'Two projects.',
            basis: null,
            suggestions: [],
            links,
          },
        })
        .where(eq(askQuestions.conversationId, c.id))
      const out = await clientAs(tx, pm.user).client.ask.conversation({ conversationId: c.id })
      expect(out.conversation?.turns[0]?.reply?.links).toEqual([
        { key: 'projects', label: 'Projects', href: '/projects' },
      ])
    }))

  it('shows an erased question as neither question nor answer', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const c = await createAskConversation(tx, org, org.ownerMemberId)
      await tx
        .update(askQuestions)
        .set({ question: null, answer: null, questionErasedAt: new Date() })
        .where(eq(askQuestions.conversationId, c.id))
      const out = await clientAs(tx, org.owner).client.ask.conversation({})
      expect(out.conversation?.turns).toEqual([
        expect.objectContaining({ question: null, reply: null }),
      ])
    }))
})

describe('ask: availability', () => {
  it('answers not found for both procedures when ai.ask is off, before any permission', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await setOverride(tx, org, { kind: 'release', key: 'ai.ask', enabled: false })
      const sales = await createMember(tx, org, { role: 'sales' })
      for (const user of [org.owner, sales.user]) {
        const { client } = clientAs(tx, user)
        await expect(client.ask.ask({ question: 'Overdue?', page })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(client.ask.conversation({})).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('refuses 13 questions in a minute from one person', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner, { rateLimit: true })
      // Each starts its own conversation, so the 10-question cap isn't what refuses.
      for (let i = 0; i < 12; i++) await client.ask.ask({ question: `Question ${i}`, page })
      await expect(client.ask.ask({ question: 'One more', page })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }))
})
