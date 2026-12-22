import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents, receiptAllocations, receipts, subscriptions, units } from '@/db/schema'
import { completeKyc } from '@/modules/sales/buyers.test-world'
import { sweepSales } from '@/modules/sales/settle'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { createBuyer, createKycFile } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { receiptsWorld } from './receipts.test-world'
import { expectedAllocation } from './receipts-read'

// Real commits on separate pool connections (payments plan §10 *Concurrency*, decision 0042's
// lock order): a receipt locks the subscription before it writes, so it and the sweep, a KYC
// verify, or another receipt on the same sale end one way and never half-way.

const RACES = { timeout: 60_000 }
const TODAY = lagosTodayIso()

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function committedWorld() {
  const w = await db.transaction((tx) => receiptsWorld(tx))
  const client = (user: typeof w.grace.user) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage })
  const unitId = async (number: string) => {
    const [u] = await db
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.organizationId, w.org.id), eq(units.number, number)))
    if (!u) throw new Error(`no unit ${number}`)
    return u.id
  }
  const offer = async (unit: string, contactId: string) => {
    const out = await client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: await unitId(unit),
        contactId,
        priceListId: w.list.id,
        listPrice: unit.startsWith('C') ? '98000000.00' : '85000000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    return out.subscription.id
  }
  /** The record input as the sheet sends it, its preview taken before the race. */
  const input = async (subscriptionId: string, amount: string, reference: string) => ({
    subscriptionId,
    amount,
    currency: 'NGN' as const,
    receivedOn: TODAY,
    method: 'bank_transfer' as const,
    collectionAccountId: w.wema,
    bankReference: reference,
    note: null,
    fx: null,
    expectedAllocation: await expectedAllocation(db, w.org.id, subscriptionId, amount, TODAY),
    duplicateOf: null,
    emailReceipt: false,
  })
  return { ...w, client, unitId, offer, input }
}

describe('receipts under concurrent requests', RACES, () => {
  it('a receipt and the sweep on an ended offer: lockForMoney first, so the offer either lapses before the receipt (refused) or takes the money and never lapses', async () => {
    const w = await committedWorld()
    for (const unit of ['A-02', 'A-03', 'C-01']) {
      const sub = await w.offer(unit, w.adaeze.id)
      // The offer ended yesterday (test-only shortcut past the flow guards).
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx
          .update(subscriptions)
          .set({
            subscribedOn: addDays(TODAY, -10),
            offerFirstUntil: addDays(TODAY, -5),
            offerValidUntil: addDays(TODAY, -1),
          })
          .where(eq(subscriptions.id, sub))
      })
      const ready = await w.input(sub, '1000000.00', `race-${unit}`)
      const [, paid] = await Promise.allSettled([
        sweepSales(db, new Date()),
        w.client(w.tunde.user).client.finance.receipts.record(ready),
      ])
      const [s] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub))
      const counted = await db
        .select()
        .from(receipts)
        .where(and(eq(receipts.subscriptionId, sub), sql`${receipts.status} <> 'reversed'`))
      if (outcome(paid) === 'ok') {
        expect(s?.status).toBe('offered')
        expect(counted).toHaveLength(1)
        // The next sweep leaves it alone too: it took money.
        await sweepSales(db, new Date())
        const [again] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub))
        expect(again?.status).toBe('offered')
      } else {
        expect(outcome(paid)).toBe('CONFLICT:subscription_closed')
        expect(s?.status).toBe('lapsed')
        expect(counted).toHaveLength(0)
      }
    }
  })

  it('activates exactly once when the deposit and the KYC verify land at the same moment', async () => {
    const w = await committedWorld()
    const emeka = await createBuyer(db, w.org, {
      name: 'Emeka Obi',
      phone: '+2348067770011',
      email: 'emeka.obi@example.com',
      country: 'NG',
    })
    const scan = await createKycFile(db, w.org, { uploadedBy: w.grace.user, storage: w.storage })
    const saved = await w
      .client(w.grace.user)
      .client.sales.kyc.save(completeKyc(emeka.id, 1, scan.id, { idNumber: 'A07211458' }))
    const sub = await w.offer('C-02', emeka.id)
    const deposit = await w.input(sub, '29400000.00', 'FT-EMEKA-DEP')
    const results = await Promise.allSettled([
      w.client(w.tunde.user).client.finance.receipts.record(deposit),
      w
        .client(w.org.owner)
        .client.sales.kyc.verify({ contactId: emeka.id, expectedVersion: saved.version }),
    ])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    const [s] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub))
    expect(s?.status).toBe('active')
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
  })

  it('takes two receipts on one sale at once without over-filling a row: one waits, the other re-plans', async () => {
    const w = await committedWorld()
    const sub = await w.offer('A-02', w.adaeze.id)
    // Both previews put all of it on the deposit; whichever goes second would now spill.
    const a = await w.input(sub, '25500000.00', 'FT-A')
    const b = await w.input(sub, '25500000.00', 'FT-B')
    const tunde = w.client(w.tunde.user).client
    const results = (
      await Promise.allSettled([tunde.finance.receipts.record(a), tunde.finance.receipts.record(b)])
    ).map(outcome)
    expect(results.sort()).toEqual(['CONFLICT:allocation_changed', 'ok'])
    const [sum] = await db
      .select({ s: sql<string>`coalesce(sum(${receiptAllocations.amount}), 0)::text` })
      .from(receiptAllocations)
      .where(eq(receiptAllocations.subscriptionId, sub))
    expect(sum?.s).toBe('25500000.00')
    // The one refused is recorded again with a fresh preview: the rest, oldest first.
    const [won] = await db
      .select({ ref: receipts.bankReference })
      .from(receipts)
      .where(eq(receipts.subscriptionId, sub))
    const lost = won?.ref === 'FT-A' ? 'FT-B' : 'FT-A'
    const again = await tunde.finance.receipts.record(await w.input(sub, '25500000.00', lost))
    expect(again.receipt.appliedTo[0]).toMatchObject({ label: 'Instalment 1', status: 'paid' })
    const numbers = await db
      .select({ n: receipts.number })
      .from(receipts)
      .where(eq(receipts.organizationId, w.org.id))
    expect(numbers.map((r) => r.n).sort()).toEqual([1, 2])
  })

  it('holds exactly one of two same-day cash receipts of 0.6 × the limit on two sales of one buyer', async () => {
    const w = await committedWorld()
    const a02 = await w.offer('A-02', w.adaeze.id)
    const a03 = await w.offer('A-03', w.adaeze.id)
    const cash = async (sub: string, reference: string) => ({
      ...(await w.input(sub, '3000000.00', reference)),
      method: 'cash' as const,
    })
    const inputs = [await cash(a02, 'CASH-A02'), await cash(a03, 'CASH-A03')]
    const tunde = w.client(w.tunde.user).client
    const results = await Promise.allSettled(inputs.map((i) => tunde.finance.receipts.record(i)))
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    const held = results.map((r) => r.status === 'fulfilled' && r.value.held).sort()
    expect(held).toEqual([false, true])
  })
})
