import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents, reservations, subscriptions, units } from '@/db/schema'
import { contextFor } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { sweepSales } from './settle'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Real commits on separate pool connections (slice 3 plan §12 *Concurrency*, decision 0042's lock
// order): the unit lock makes two sales of one unit end one way; the subscription lock makes a
// receipt and a KYC verify landing together activate exactly once (that race, with real
// receipts, is in modules/payments/receipts.concurrency.test.ts).

const RACES = { timeout: 30_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

const createdOrConflict = (r: PromiseSettledResult<{ status: string }>) =>
  r.status === 'fulfilled' ? r.value.status : outcome(r)

/** The world, committed (its factories need a transaction), with clients on the pool. */
async function committedWorld() {
  const w = await db.transaction((tx) => subscribeWorld(tx))
  const ids = await db
    .select({ id: units.id, number: units.number })
    .from(units)
    .where(eq(units.organizationId, w.org.id))
  const unitId = async (number: string) => {
    const u = ids.find((x) => x.number === number)
    if (!u) throw new Error(`no unit ${number}`)
    return u.id
  }
  const client = (user: typeof w.grace.user) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage })
  const ctxOf = (user: typeof w.grace.user) => contextFor(db, user, w.org)
  return { ...w, unitId, client, ctxOf }
}

describe('reserve and subscribe under concurrent requests', RACES, () => {
  it('lets one of two agents reserve the same unit; the other is told it was just taken', async () => {
    const w = await committedWorld()
    const a02 = await w.unitId('A-02')
    const hold = (contactId: string) =>
      w.client(w.grace.user).client.sales.reservations.create({
        unitId: a02,
        buyer: { contactId },
      })
    const results = (await Promise.allSettled([hold(w.adaeze.id), hold(w.chidi.id)])).map(outcome)
    expect(results.sort()).toEqual(['CONFLICT:unit_taken', 'ok'])
    const active = await db
      .select()
      .from(reservations)
      .where(and(eq(reservations.unitId, a02), eq(reservations.status, 'active')))
    expect(active).toHaveLength(1)
  })

  it('creates one of two subscriptions on the same unit', async () => {
    const w = await committedWorld()
    const a03 = await w.unitId('A-03')
    const create = (contactId: string) =>
      w.client(w.grace.user).client.sales.subscriptions.create(
        saleInput({
          unitId: a03,
          contactId,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
          emailLetter: false,
        }),
      )
    const results = (await Promise.allSettled([create(w.adaeze.id), create(w.chidi.id)])).map(
      createdOrConflict,
    )
    expect(results.sort()).toEqual(['CONFLICT:unit_taken', 'created'])
    const subs = await db.select().from(subscriptions).where(eq(subscriptions.unitId, a03))
    expect(subs).toHaveLength(1)
  })

  it('settles an ended hold once when the sweep and a create meet on its unit', async () => {
    const w = await committedWorld()
    const c01 = await w.unitId('C-01')
    const held = await w
      .client(w.grace.user)
      .client.sales.reservations.create({ unitId: c01, buyer: { contactId: w.adaeze.id } })
    // The hold ran out (test-only shortcut past the flow guard).
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(reservations)
        .set({
          createdAt: new Date(Date.now() - 3 * 3_600_000),
          heldUntil: new Date(Date.now() - 60_000),
        })
        .where(eq(reservations.id, held.id))
    })
    const [sweep, created] = await Promise.allSettled([
      sweepSales(db, new Date()),
      w.client(w.grace.user).client.sales.subscriptions.create(
        saleInput({
          unitId: c01,
          contactId: w.chidi.id,
          priceListId: w.list.id,
          listPrice: '98000000.00',
          plan: w.plan24,
          emailLetter: false,
        }),
      ),
    ])
    expect(sweep.status).toBe('fulfilled')
    expect(created.status === 'fulfilled' && created.value.status).toBe('created')
    const [ended] = await db.select().from(reservations).where(eq(reservations.id, held.id))
    expect(ended?.status).toBe('expired')
    const expiries = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, w.org.id),
          eq(auditEvents.action, 'sales.reservation.expired'),
        ),
      )
    expect(expiries).toHaveLength(1)
    const [u] = await db.select({ status: units.status }).from(units).where(eq(units.id, c01))
    expect(u?.status).toBe('reserved')
  })
})
