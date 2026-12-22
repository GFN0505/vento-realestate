import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { buyerKyc, salesDocuments, subscriptions, unitAllocations, units } from '@/db/schema'
import { flagKyc } from '@/modules/sales/kyc.service'
import { contextFor, type TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { allocationWorld, TO_FIFTY } from './allocation.test-world'

// Real commits on separate pool connections (slice 6 plan §8 *Concurrency*): allocate locks the
// project, the land, the unit and the sale before it reads the money, so a second allocate or a
// reversal ends one way and never half-way.

const RACES = { timeout: 60_000 }

/** Adaeze's sale at 50%, committed; the race runs on pool clients. */
async function committedWorld() {
  const { w, late, reversal } = await db.transaction(async (tx) => {
    const w = await allocationWorld(tx)
    const late = await w.pay(TO_FIFTY)
    // A reversal of the receipt that reached 50%, waiting for Finance's approval.
    await w.reverseRule()
    const asked = await w.as(w.tunde.user).client.finance.receipts.reverse({
      id: late.receipt.id,
      reason: 'wrong_amount',
      note: 'Bounced',
    })
    if (asked.status !== 'pending') throw new Error('expected pending')
    return { w, late, reversal: asked.requestId }
  })
  const client = (user: TestUser) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
  const version = async () =>
    (
      await db
        .select({ v: subscriptions.version })
        .from(subscriptions)
        .where(eq(subscriptions.id, w.sub))
    )[0]?.v ?? 0
  const allocate = (user: TestUser, expectedVersion: number) =>
    client(user).sales.subscriptions.allocate({ id: w.sub, expectedVersion, emailLetter: false })
  return { ...w, late, reversal, client, version, allocate }
}

/** Until another session waits for a lock on a buyer_kyc row (allocate's FOR SHARE). */
async function waitForKycWaiter(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const result = await db.execute<{ waiting: boolean }>(sql`
      select exists (select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and state = 'active'
          and query ilike '%from "buyer_kyc"%for share%'
          and query not ilike '%pg_stat_activity%') as waiting`)
    if (result.rows[0]?.waiting) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('nobody waited for the KYC row')
}

async function kycVersion(organizationId: string, contactId: string) {
  const [k] = await db
    .select({ v: buyerKyc.version })
    .from(buyerKyc)
    .where(and(eq(buyerKyc.organizationId, organizationId), eq(buyerKyc.contactId, contactId)))
  return k?.v ?? 0
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

describe('allocation under concurrent requests', RACES, () => {
  it('two Allocate taps on one sale: one letter, one allocation, the other refused', async () => {
    const w = await committedWorld()
    const version = await w.version()
    const results = await Promise.allSettled([
      w.allocate(w.grace.user, version),
      w.allocate(w.org.owner, version),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:stale', 'ok'])
    const allocations = await db
      .select({ id: unitAllocations.id })
      .from(unitAllocations)
      .where(eq(unitAllocations.subscriptionId, w.sub))
    expect(allocations).toHaveLength(1)
    const letters = await db
      .select({ kind: salesDocuments.kind })
      .from(salesDocuments)
      .where(eq(salesDocuments.subscriptionId, w.sub))
    expect(letters.filter((l) => l.kind === 'allocation_letter')).toHaveLength(1)
  })

  it('Allocate and approving a reversal of the receipt that reached the threshold: either order, never both half-done', async () => {
    const w = await committedWorld()
    const version = await w.version()
    const [allocated, reversed] = await Promise.allSettled([
      w.allocate(w.grace.user, version),
      w.client(w.aisha.user).approvals.decide({ requestId: w.reversal, decision: 'approve' }),
    ])
    expect(outcome(reversed), String((reversed as { reason?: unknown }).reason)).toBe('ok')
    const [unit] = await db
      .select({ status: units.status })
      .from(units)
      .innerJoin(subscriptions, eq(subscriptions.unitId, units.id))
      .where(eq(subscriptions.id, w.sub))
    const current = await db
      .select({ percent: unitAllocations.percentPaid })
      .from(unitAllocations)
      .where(eq(unitAllocations.subscriptionId, w.sub))
    if (allocated.status === 'fulfilled') {
      // Allocated first at 50%; the reversal leaves it, and the detail warns.
      expect(current).toEqual([{ percent: 50 }])
      expect(unit?.status).toBe('allocated')
      const detail = await w.client(w.grace.user).sales.subscriptions.get({ id: w.sub })
      expect(detail.warnings).toContain('Allocated at 50% paid; now 30% paid.')
    } else {
      // Reversed first: allocate read 30% under the lock (or a stale version) and refused.
      expect(outcome(allocated)).toMatch(/^CONFLICT:(below_threshold|stale)$/)
      expect(current).toEqual([])
      expect(unit?.status).toBe('subscribed')
    }
  })
})

describe('allocation racing a KYC flag', RACES, () => {
  it('a flag holding the KYC row: Allocate waits for it, then reads the flag and refuses', async () => {
    const w = await committedWorld()
    const version = await w.version()
    const ctx = await contextFor(db, w.org.owner, w.org)
    let release = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    let flagged = () => {}
    const flagHeld = new Promise<void>((r) => {
      flagged = r
    })
    const flagging = db.transaction(async (tx) => {
      await flagKyc(
        { ...ctx, db: tx },
        {
          contactId: w.adaeze.id,
          expectedVersion: await kycVersion(w.org.id, w.adaeze.id),
          note: 'Name differs on the ID',
        },
      )
      flagged()
      await gate
    })
    await flagHeld
    const allocating = w.allocate(w.grace.user, version)
    await waitForKycWaiter()
    release()
    await flagging
    await expect(allocating).rejects.toMatchObject({ data: { reason: 'kyc_not_satisfied' } })
    const current = await db
      .select({ id: unitAllocations.id })
      .from(unitAllocations)
      .where(eq(unitAllocations.subscriptionId, w.sub))
    expect(current).toEqual([])
  })

  it('Allocate and a flag at once: one order or the other, no deadlock, never allocated after the flag', async () => {
    const w = await committedWorld()
    const version = await w.version()
    const [allocated, flagged] = await Promise.allSettled([
      w.allocate(w.grace.user, version),
      w.client(w.org.owner).sales.kyc.flag({
        contactId: w.adaeze.id,
        expectedVersion: await kycVersion(w.org.id, w.adaeze.id),
        note: 'Name differs on the ID',
      }),
    ])
    expect(outcome(flagged)).toBe('ok')
    // Either allocated first (then flagged), or refused for the flag: nothing else.
    expect(outcome(allocated)).toMatch(/^(ok|CONFLICT:kyc_not_satisfied)$/)
    const current = await db
      .select({ id: unitAllocations.id })
      .from(unitAllocations)
      .where(eq(unitAllocations.subscriptionId, w.sub))
    expect(current).toHaveLength(allocated.status === 'fulfilled' ? 1 : 0)
  })
})
