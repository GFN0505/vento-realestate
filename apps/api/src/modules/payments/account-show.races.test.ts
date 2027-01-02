import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { approvalRequests, auditEvents, collectionAccounts } from '@/db/schema'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { gtb, showWorld, WHY } from './account-show.test-world'

// B7 (decision 0098) on real connections: two owners deciding at once, and an approval racing
// an instant change. Either side may win; the account moves once and buyers never see a mix.

const T = { timeout: 120_000 }

// The world's own clients are bound to the setup transaction: these use the pool.
const committed = (user: Parameters<typeof clientAs>[1]) => clientAs(db, user).client

/** A committed world with a second owner and a new shown account waiting for one of them. */
async function waiting() {
  const w = await db.transaction(async (tx) => {
    const world = await showWorld(tx)
    const ada = await createMember(tx, world.org, { role: 'owner' })
    return { ...world, ada }
  })
  const made = await committed(w.tunde.user).finance.collectionAccounts.create({
    ...gtb(w.victoria.id),
    reason: WHY,
  })
  const requestId = made.waiting?.requestId ?? ''
  return { ...w, made, requestId, as: committed }
}

const stateOf = async (organizationId: string, id: string) => {
  const [account] = await db
    .select({
      shown: collectionAccounts.showOnLetters,
      version: collectionAccounts.version,
      archivedAt: collectionAccounts.archivedAt,
    })
    .from(collectionAccounts)
    .where(eq(collectionAccounts.id, id))
  const updates = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetId, id),
        eq(auditEvents.action, 'finance.collection_account.updated'),
      ),
    )
  const [request] = await db
    .select({ status: approvalRequests.status })
    .from(approvalRequests)
    .where(
      and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.subjectId, id)),
    )
  return { ...account, updates: updates.length, status: request?.status }
}

describe('deciding a bank account change at the same moment', T, () => {
  it('applies it once when two owners approve together', async () => {
    const w = await waiting()
    const approve = (user: Parameters<typeof w.as>[0]) =>
      w.as(user).approvals.decide({ requestId: w.requestId, decision: 'approve' })

    const results = await Promise.allSettled([approve(w.org.owner), approve(w.ada.user)])

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await stateOf(w.org.id, w.made.id)).toMatchObject({
      shown: true,
      version: w.made.version + 1,
      updates: 1,
      status: 'approved',
    })
  })

  it('never shows an account archived as it was being approved', async () => {
    const w = await waiting()

    await Promise.allSettled([
      w.as(w.org.owner).approvals.decide({ requestId: w.requestId, decision: 'approve' }),
      w.as(w.tunde.user).finance.collectionAccounts.archive({ id: w.made.id }),
    ])

    const state = await stateOf(w.org.id, w.made.id)
    expect(state.archivedAt).not.toBeNull()
    // Approve first: applied then archived. Archive first: cancelled, never shown.
    expect([
      ['approved', true, 1],
      ['cancelled', false, 0],
    ]).toContainEqual([state.status, state.shown, state.updates])
  })

  it('opens one request when two people add the same account at once', async () => {
    const w = await waiting()
    const add = () =>
      w.as(w.tunde.user).finance.collectionAccounts.create({
        ...gtb(w.victoria.id, { number: '0345678912' }),
        reason: WHY,
      })

    const results = await Promise.allSettled([add(), add()])

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const requests = await db
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(eq(approvalRequests.organizationId, w.org.id), eq(approvalRequests.status, 'pending')),
      )
    // The one from setup and the winner's.
    expect(requests).toHaveLength(2)
  })
})
