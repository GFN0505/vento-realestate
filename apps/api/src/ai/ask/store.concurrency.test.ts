import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { askQuestions } from '@/db/schema'
import {
  contextFor,
  createAskConversation,
  createMember,
  createOrganization,
} from '@/test/factories'
import { reserveQuestion } from './store'

// Real commits on separate pool connections: the only way to prove two questions at the 40th
// can't both pass (the organization's advisory lock, plan ask-brick-1 §2). Each run makes its
// own standard organization, so runs never collide.

describe('Ask store under concurrency', () => {
  it('lets exactly one of two questions through at 39 of 40', async () => {
    const org = await createOrganization(db, { releaseGroup: 'standard' })
    const colleague = await createMember(db, org, { role: 'admin' })
    const now = new Date()
    for (const memberId of [org.ownerMemberId, colleague.member.id]) {
      await createAskConversation(db, org, memberId, Array(10).fill({ createdAt: now }))
    }
    await createAskConversation(db, org, org.ownerMemberId, Array(10).fill({ createdAt: now }))
    await createAskConversation(db, org, colleague.member.id, Array(9).fill({ createdAt: now }))
    const [olumide, ngozi] = await Promise.all([
      contextFor(db, org.owner, org),
      contextFor(db, colleague.user, org),
    ])
    const question = { question: 'How much is overdue?', pageKey: 'home' as const }
    const results = await Promise.all([
      reserveQuestion(olumide, question, now),
      reserveQuestion(ngozi, question, now),
    ])
    expect(results.map((r) => r.kind).sort()).toEqual(['limit_reached', 'reserved'])
    const stored = await db
      .select({ id: askQuestions.id })
      .from(askQuestions)
      .where(eq(askQuestions.organizationId, org.id))
    expect(stored).toHaveLength(40)
  })
})
