import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { processEvent } from './events'
import {
  eventOf,
  type MoneyWorld,
  moneyWorld,
  paidAtOn,
  paystackReceipts,
} from './money.test-world'

// Every procedure slice 12 serves (plan §6, §9 "Isolation"): permissions, the feature flag,
// the list's shape, Try again, the card's payments line and Finance home's item.

const T = { timeout: 120_000 }
const nobody = { customerCode: 'CUS_nobody', accountNumber: '9900000000' }
const ANY_ID = '01940000-0000-7000-8000-000000000000'

const world = async (tx: DbOrTx) => ({ ...(await moneyWorld(tx)), tx })

async function queue(w: MoneyWorld, naira: string, o: { day?: string; currency?: string } = {}) {
  const v = w.transfer(naira, {
    to: nobody,
    currency: o.currency ?? 'NGN',
    paidAt: paidAtOn(o.day ?? TODAY),
  })
  expect(await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))).toBe('queued')
  return v
}

async function givenUp(w: MoneyWorld) {
  const id = await w.store(w.transfer('5.00'))
  await w.tx.execute(sql`update provider_events set status = 'failed', attempts = 8
    where id = ${id}`)
  return id
}

const calls = (w: MoneyWorld, c: ReturnType<MoneyWorld['client']>['client']) => [
  () => c.paystack.unmatched({}),
  () => c.paystack.unmatchedItem({ id: ANY_ID }),
  () => c.paystack.retryEvents({ entityId: w.victoria.id }),
  () => c.paystack.requery({ subscriptionId: w.adaezeSale, paidOn: TODAY }),
  () => c.paystack.payLink({ subscriptionId: w.adaezeSale }),
]

async function codesOf(list: (() => Promise<unknown>)[]) {
  const out: string[] = []
  for (const call of list) {
    out.push(
      await call().then(
        () => 'ok',
        (e: { code?: string }) => e.code ?? 'ERROR',
      ),
    )
  }
  return out
}

describe('who may call what', T, () => {
  // unmatched, unmatchedItem, retryEvents, requery, payLink.
  it.each([
    ['viewer', ['ok', 'NOT_FOUND', 'FORBIDDEN', 'FORBIDDEN', 'ok']],
    ['sales', ['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'ok']],
    ['hr', ['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']],
    ['finance', ['ok', 'NOT_FOUND', 'CONFLICT', 'ok', 'ok']],
  ] as const)('%s', (role, expected) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const m = await createMember(tx, w.org, { role })
      expect(await codesOf(calls(w, w.client(m.user).client))).toEqual(expected)
    }),
  )

  it('answers NOT_FOUND to all five with the feature off, while money is still receipted', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const c = w.client(w.tunde.user).client
      expect(await codesOf(calls(w, c))).toEqual(Array(5).fill('NOT_FOUND'))
      const v = w.transfer('1000.00')
      expect(await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))).toBe('verified')
      await queue(w, '2000.00')
      expect((await c.finance.home({})).unmatched).toBeUndefined()
    }))
})

describe('the list’s shape', T, () => {
  async function three(w: MoneyWorld) {
    await queue(w, '300.00', { day: TODAY })
    await queue(w, '100.00', { day: addDays(TODAY, -2) })
    await queue(w, '200.00', { day: addDays(TODAY, -1) })
    return w.client(w.tunde.user).client.paystack
  }

  it('pages oldest first, with the total and naira sum of every page', () =>
    withRollback(async (tx) => {
      const c = await three(await world(tx))
      const one = await c.unmatched({ page: 1, pageSize: 2 })
      expect(one).toMatchObject({ page: 1, pageSize: 2, total: 3, naira: '600.00' })
      expect(one.items.map((i) => i.amount)).toEqual(['100.00', '200.00'])
      const two = await c.unmatched({ page: 2, pageSize: 2 })
      expect(two).toMatchObject({ page: 2, total: 3, naira: '600.00' })
      expect(two.items.map((i) => i.amount)).toEqual(['300.00'])
    }))

  it('still says how many there are on a page past the end', () =>
    withRollback(async (tx) => {
      const c = await three(await world(tx))
      expect(await c.unmatched({ page: 3, pageSize: 2 })).toMatchObject({
        items: [],
        total: 3,
        naira: '600.00',
      })
    }))

  it('reads a row with no posting yet for dollars, left out of the naira sum', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await queue(w, '100.00', { currency: 'USD' })
      const c = w.client(w.tunde.user).client.paystack
      const list = await c.unmatched({})
      expect(list).toMatchObject({ total: 1, naira: '0.00' })
      const item = await c.unmatchedItem({ id: list.items[0]?.id ?? '' })
      expect(item).toMatchObject({ currency: 'USD', posted: null })
    }))
})

describe('Try again', T, () => {
  it('re-queues only this organization’s given-up payments, leaving those still retrying', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      const theirs = await givenUp(other)
      await givenUp(w)
      const retrying = await w.store(w.transfer('6.00'))
      await tx.execute(sql`update provider_events set status = 'failed', attempts = 2,
        next_attempt_at = now() + interval '2 minutes' where id = ${retrying}`)
      const { retryEvents } = await import('./retry-events')
      expect(await retryEvents(w.ctx.tunde, { entityId: w.victoria.id })).toMatchObject({
        queued: 1,
      })
      expect(await eventOf(tx, retrying)).toMatchObject({ attempts: 2 })
      expect(await eventOf(tx, theirs)).toMatchObject({ attempts: 8, next_attempt_at: null })
    }))

  it('is NOT_FOUND for a company outside the member’s scope', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await givenUp(w)
      const m = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const c = w.client(m.user).client.paystack
      await expect(c.retryEvents({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('through the procedure, checks them with Paystack straight after', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    const v = w.transfer('1000.00')
    const id = await w.store(v, { on: db })
    await db.execute(sql`update provider_events set status = 'failed', attempts = 8
      where id = ${id}`)
    const { client } = clientAs(db, w.tunde.user, { paystack: w.answerBy(v) })
    expect(await client.paystack.retryEvents({ entityId: w.victoria.id })).toEqual({ queued: 1 })
    await vi.waitFor(async () => expect((await eventOf(db, id)).status).toBe('verified'), {
      timeout: 30_000,
    })
    await vi.waitFor(
      async () => {
        const pdf = await db.execute<{ emailed_at: string | null }>(sql`select
          emailed_at::text as emailed_at from receipts where organization_id = ${w.org.id}
          and paystack_transaction_id is not null`)
        expect(pdf.rows[0]?.emailed_at).toBeTruthy()
      },
      { timeout: 30_000 },
    )
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(1)
  })
})

describe('the card’s payments line and Finance home', T, () => {
  it('shows no last receipt for queued money, and no payment still retrying as stuck', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await queue(w, '100.00')
      const id = await w.store(w.transfer('6.00'))
      await tx.execute(sql`update provider_events set status = 'failed', attempts = 2,
        next_attempt_at = now() where id = ${id}`)
      const c = w.client(w.tunde.user).client.paystack
      const card = (await c.companies({ entityId: w.victoria.id })).items[0]
      expect(card?.connection?.payments).toMatchObject({ lastReceiptAt: null, stuck: 0 })
    }))

  it('counts every open row, sums only naira, and follows the company filter and scope', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await queue(w, '100.00')
      await queue(w, '50.00', { currency: 'USD' })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const elsewhere = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const home = (user: Parameters<MoneyWorld['client']>[0], entityId?: string) =>
        w.client(user).client.finance.home({ entityId })
      expect((await home(viewer.user)).unmatched).toEqual({ count: 2, naira: '100.00' })
      expect((await home(viewer.user, w.parkview.id)).unmatched).toBeUndefined()
      expect((await home(elsewhere.user)).unmatched).toBeUndefined()
    }))
})

describe('sums past one amount’s limit', T, () => {
  // Two of the largest amounts a column holds: their sum is past it, and still a sum to show
  // (it once took Finance home down).
  it('adds them up on the list and on Finance home', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await queue(w, '999999999999.99')
      await queue(w, '999999999999.99')
      const c = w.client(w.tunde.user).client
      expect(await c.paystack.unmatched({})).toMatchObject({
        total: 2,
        naira: '1999999999999.98',
      })
      expect((await c.finance.home({})).unmatched).toEqual({
        count: 2,
        naira: '1999999999999.98',
      })
    }))
})
