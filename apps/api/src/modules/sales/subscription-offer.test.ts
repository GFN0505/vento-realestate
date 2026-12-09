import { addDays } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, priceLists, salesDocuments, scheduleRows } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPriceList } from '@/test/factories'
import { TODAY } from './sales.test-world'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Extend offer (slice 3 plan §5, payments question 13): the deposit date moves, and with it the
// charges due with the deposit (every row on an outright plan); never past the first instalment.

const LEGAL = { label: 'Legal fee', amount: '4250000.00', due: 'with_deposit' as const }
const SURVEY = { label: 'Survey plan', amount: '500000.00', due: 'with_last_instalment' as const }

/** Today's list with a 5% legal fee (with the deposit) and a ₦500,000 survey (with the last). */
async function world(tx: DbOrTx) {
  const w = await subscribeWorld(tx)
  // The world's list becomes yesterday's (test-only shortcut past the approved-list guard).
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx
    .update(priceLists)
    .set({ effectiveFrom: sql`${TODAY}::date - 1` })
    .where(eq(priceLists.id, w.list.id))
  await tx.execute(sql`set local session_replication_role = origin`)
  const list = await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [
      { typeId: w.t3.id, price: '85000000.00' },
      { typeId: w.t4.id, price: '98000000.00' },
    ],
    charges: [
      { name: 'Legal fee', basis: 'percent', percent: '5', due: 'with_deposit' },
      { name: 'Survey plan', basis: 'fixed', amount: '500000', due: 'with_last_instalment' },
    ],
  })
  const grace = w.client(w.grace.user).client
  const offer = async (plan: typeof w.plan24, extra: { firstInstalmentOn?: string } = {}) => {
    const out = await grace.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId('A-02'),
        contactId: w.adaeze.id,
        priceListId: list.id,
        listPrice: '85000000.00',
        plan,
        charges: [LEGAL, SURVEY],
        emailLetter: false,
        ...extra,
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    return out.subscription
  }
  const dates = async (id: string) =>
    (
      await tx
        .select({ kind: scheduleRows.kind, label: scheduleRows.label, dueOn: scheduleRows.dueOn })
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, id))
        .orderBy(asc(scheduleRows.position))
    ).map((r) => [r.kind === 'instalment' ? 'instalment' : r.label, r.dueOn] as const)
  return { ...w, grace, offer, dates }
}

describe('sales.subscriptions.extendOffer', () => {
  it('moves the deposit and the charge due with it, issues letter v2 and audits', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sub = await w.offer(w.plan24)
      const before = await w.dates(sub.id)
      const until = addDays(sub.offerValidUntil, 5)
      await w.grace.sales.subscriptions.extendOffer({
        id: sub.id,
        expectedVersion: 1,
        until,
        reason: 'Waiting on her bank transfer',
        emailLetter: false,
      })
      const after = await w.dates(sub.id)
      const moved = after.filter(([label], i) => before[i]?.[1] !== after[i]?.[1]).map(([l]) => l)
      expect(moved).toEqual(['Deposit', 'Legal fee'])
      expect(after.find(([l]) => l === 'Deposit')?.[1]).toBe(until)
      const letters = await tx
        .select({ version: salesDocuments.version, status: salesDocuments.status })
        .from(salesDocuments)
        .where(eq(salesDocuments.subscriptionId, sub.id))
        .orderBy(asc(salesDocuments.version))
      expect(letters).toEqual([
        { version: 1, status: 'superseded' },
        { version: 2, status: 'issued' },
      ])
      const audits = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, sub.id)))
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'sales.schedule.deposit_moved',
          'sales.subscription.offer_extended',
        ]),
      )
    }))

  it('refuses a date on or after the first instalment', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const deposit = addDays(TODAY, 7)
      const sub = await w.offer(w.plan24, { firstInstalmentOn: addDays(deposit, 2) })
      await expect(
        w.grace.sales.subscriptions.extendOffer({
          id: sub.id,
          expectedVersion: 1,
          until: addDays(deposit, 2),
          reason: 'Waiting on her bank transfer',
          emailLetter: false,
        }),
      ).rejects.toMatchObject({ data: { reason: 'extend_past_first_instalment' } })
    }))

  it('moves every row of an outright plan, the last-instalment charge included', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sub = await w.offer(w.outright)
      const until = addDays(sub.offerValidUntil, 3)
      await w.grace.sales.subscriptions.extendOffer({
        id: sub.id,
        expectedVersion: 1,
        until,
        reason: 'Funds clearing at her bank',
        emailLetter: false,
      })
      const after = await w.dates(sub.id)
      expect(after.length).toBeGreaterThanOrEqual(3)
      expect(after.every(([, dueOn]) => dueOn === until)).toBe(true)
    }))
})
