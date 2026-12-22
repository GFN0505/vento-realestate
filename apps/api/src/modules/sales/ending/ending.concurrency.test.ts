import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { subscriptionEndings, subscriptions } from '@/db/schema'
import { createMember, type TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type EndingWorld, endingWorld } from './ending.test-world'

// Real commits on separate pool connections (Sales slice 7 plan §8 *Concurrency*): an ending
// serialises with a receipt, another ending and an approval on the same sale through its lock
// order (project → buyer KEY SHARE → subscription → unit), so the later one always sees the
// earlier one's commit, and nothing deadlocks.

const RACES = { timeout: 60_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

type People = { grace: TestUser; tunde: TestUser; aisha: TestUser; owner: TestUser }

/** A committed world; every input is read inside its transaction, while its helpers still work. */
async function committed<T>(build: (w: EndingWorld) => Promise<T>) {
  return db.transaction(async (tx) => {
    const w = await endingWorld(tx)
    const out = await build(w)
    const people: People = {
      grace: w.grace.user,
      tunde: w.tunde.user,
      aisha: w.aisha.user,
      owner: w.org.owner,
    }
    return { orgId: w.org.id, people, out }
  })
}

const as = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client

const statusOf = async (id: string) =>
  (
    await db.select({ s: subscriptions.status }).from(subscriptions).where(eq(subscriptions.id, id))
  )[0]?.s

const endings = (id: string) =>
  db.select().from(subscriptionEndings).where(eq(subscriptionEndings.subscriptionId, id))

describe('ending a sale under concurrent requests', RACES, () => {
  it('ending at once vs a receipt on the same offer: one wins, the other sees it', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const sub = await w.offer('A-03', w.adaeze.id)
      return {
        sub,
        end: await w.input(sub, 'cancelled'),
        receipt: await w.receiptInput(sub, '1000000.00', { email: false }),
      }
    })
    const results = await Promise.allSettled([
      as(orgId, people.grace).sales.subscriptions.end(out.end),
      as(orgId, people.tunde).finance.receipts.record(out.receipt),
    ])
    const got = results.map(outcome)
    const status = await statusOf(out.sub)
    if (got[0] === 'ok') {
      expect(got[1]).toMatch(/^CONFLICT:/)
      expect(status).toBe('cancelled')
    } else {
      expect(got).toEqual(['CONFLICT:money_received', 'ok'])
      expect(status).toBe('offered')
    }
  })

  it('two endings of one sale at once: one ends it, the other is refused', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const sub = await w.offer('A-03', w.adaeze.id)
      return { sub, end: await w.input(sub, 'cancelled') }
    })
    const results = await Promise.allSettled([
      as(orgId, people.grace).sales.subscriptions.end(out.end),
      as(orgId, people.owner).sales.subscriptions.end(out.end),
    ])
    const got = results.map(outcome).sort()
    expect(got[1]).toBe('ok')
    expect(got[0]).toMatch(/^CONFLICT:(stale|not_endable)$/)
    expect(await endings(out.sub)).toHaveLength(1)
  })

  it('two requests to end one paid sale at once: one waits, the other is refused', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      await w.endRule()
      const sub = await w.paidSale('A-02')
      // A second salesperson: the owner asking would have nobody left for the Owner step.
      const kemi = await createMember(w.tx, w.org, { role: 'sales', name: 'Kemi Sales' })
      return { sub, kemi: kemi.user, end: await w.input(sub, 'cancelled') }
    })
    const results = await Promise.allSettled([
      as(orgId, people.grace).sales.subscriptions.end(out.end),
      as(orgId, out.kemi).sales.subscriptions.end(out.end),
    ])
    const got = results.map(outcome).sort()
    expect(got[1]).toBe('ok')
    expect(got[0]).toMatch(/^CONFLICT:(end_waiting|approval_pending)$/)
  })

  it('the last approval vs a receipt: the sale ends with the refund, or the request expires', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      await w.endRule()
      const sub = await w.paidSale('A-02')
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      await w.approve(w.aisha.user, asked.requestId ?? '')
      return {
        sub,
        requestId: asked.requestId ?? '',
        receipt: await w.receiptInput(sub, '500000.00', { email: false, reference: 'LATE-1' }),
      }
    })
    const results = await Promise.allSettled([
      as(orgId, people.owner).approvals.decide({ requestId: out.requestId, decision: 'approve' }),
      as(orgId, people.tunde).finance.receipts.record(out.receipt),
    ])
    const got = results.map(outcome)
    const status = await statusOf(out.sub)
    if (got[0] === 'ok') {
      expect(got[1]).toMatch(/^CONFLICT:/)
      expect(status).toBe('cancelled')
    } else {
      expect(got).toEqual(['CONFLICT:approval_stale', 'ok'])
      expect(status).toBe('active')
    }
  })
})
