import { lagosTodayIso, type SubscriptionMoney } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { auditEvents, reservations, subscriptions, units } from '@/db/schema'
import { contextFor, createBuyer, createKycFile } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { completeKyc } from './buyers.test-world'
import { lockForMoney, onMoneyChanged } from './seam'
import { sweepSales } from './settle'
import { seamCtxOf } from './subscription-access'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Real commits on separate pool connections (slice 3 plan §12 *Concurrency*, decision 0042's lock
// order): the unit lock makes two sales of one unit end one way; the subscription lock makes a
// receipt and a KYC verify landing together activate exactly once.

// Receipts arrive in PR 4. Until then a "receipt" is a committed audit row the money read treats
// as "deposit paid", written in the same transaction that calls the seam, as Payments will.
const RECEIPT = 'test.deposit_received'
vi.mock('@/modules/payments/money-read', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/modules/payments/money-read')>()
  return {
    ...real,
    subscriptionMoney: async (
      dbx: DbOrTx,
      organizationId: string,
      subs: readonly { id: string; currency: string }[],
      today: string,
    ): Promise<Map<string, SubscriptionMoney>> => {
      const money = await real.subscriptionMoney(dbx, organizationId, subs, today)
      if (subs.length === 0) return money
      const paid = await dbx
        .select({ id: auditEvents.targetId })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, organizationId),
            eq(auditEvents.action, RECEIPT),
            inArray(
              auditEvents.targetId,
              subs.map((s) => s.id),
            ),
          ),
        )
      for (const p of paid) {
        const m = p.id ? money.get(p.id) : undefined
        if (m && p.id) money.set(p.id, { ...m, depositPaid: true })
      }
      return money
    },
  }
})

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

  it('activates exactly once when the deposit and the KYC verify land at the same moment', async () => {
    const w = await committedWorld()
    const emeka = await createBuyer(db, w.org, {
      name: 'Emeka Obi',
      phone: '+2348067770011',
      country: 'NG',
    })
    const scan = await createKycFile(db, w.org, { uploadedBy: w.grace.user, storage: w.storage })
    const saved = await w
      .client(w.grace.user)
      .client.sales.kyc.save(completeKyc(emeka.id, 1, scan.id, { idNumber: 'A07211458' }))
    const out = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId('C-02'),
        contactId: emeka.id,
        priceListId: w.list.id,
        listPrice: '98000000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    const subId = out.subscription.id
    const ctx = await w.ctxOf(w.grace.user)
    const receipt = () =>
      db.transaction(async (tx) => {
        // As Payments will: lock the subscription first, then write, then tell Sales.
        await lockForMoney(tx, seamCtxOf(ctx), [subId])
        // A raw row: the marker isn't an audit action the app knows.
        await tx.insert(auditEvents).values({
          organizationId: w.org.id,
          action: RECEIPT,
          actorName: 'System',
          targetType: 'subscription',
          targetId: subId,
        })
        return onMoneyChanged(tx, seamCtxOf(ctx), [subId], lagosTodayIso())
      })
    const verify = () =>
      w
        .client(w.org.owner)
        .client.sales.kyc.verify({ contactId: emeka.id, expectedVersion: saved.version })
    const results = await Promise.allSettled([receipt(), verify()])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, subId))
    expect(sub?.status).toBe('active')
    const activations = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, w.org.id),
          eq(auditEvents.action, 'sales.subscription.activated'),
        ),
      )
    expect(activations).toHaveLength(1)
    const [u] = await db
      .select({ status: units.status })
      .from(units)
      .where(eq(units.id, sub?.unitId ?? ''))
    expect(u?.status).toBe('subscribed')
  })
})
