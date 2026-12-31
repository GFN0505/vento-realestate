import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { processEvent } from './events'
import { type MoneyWorld, moneyWorld, paystackReceipts, unmatchedOf } from './money.test-world'
import { linkFactsBySales, payLinkOf } from './pay-links'

// Who sees and does what with Paystack money (Finance slice 12 plan §6, §9 "Isolation"): Finance
// view reads Unmatched money in (the member's companies; project-limited members see none),
// Finance create retries, and another organization's or an out-of-scope company's ids answer
// NOT_FOUND on all five procedures. The organization is always the connection's: a webhook for
// organization A naming B's buyer writes nothing into B.

const T = { timeout: 120_000 }

/** One payment into an account that is no buyer's: one open row. */
async function queuedOne(w: MoneyWorld, naira = '500000.00') {
  const v = w.transfer(naira, { to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' } })
  expect(await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))).toBe('queued')
  const [row] = await unmatchedOf(w.tx, w.org.id)
  if (!row) throw new Error('nothing queued')
  return { v, id: row.id }
}

async function world(tx: DbOrTx) {
  return { ...(await moneyWorld(tx)), tx }
}

describe('Unmatched money in', T, () => {
  it('lists the open rows oldest first with the naira sum, and shows one with what to do', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { v, id } = await queuedOne(w)
      const finance = w.client(w.tunde.user).client.paystack
      const page = await finance.unmatched({})
      expect(page).toMatchObject({ total: 1, naira: '500000.00' })
      expect(page.items[0]).toMatchObject({
        id,
        company: { id: w.victoria.id },
        reason: 'unknown_account',
        reasonWords: "Paid into an account that isn't a buyer's",
        reference: v.reference,
        channel: 'dedicated_nuban',
        buyer: null,
        sale: null,
      })
      const item = await finance.unmatchedItem({ id })
      expect(item.whatToDo).toContain('held in suspense')
      expect(item.posted?.entryId).toBeTruthy()
      expect((await finance.unmatched({ reason: 'no_open_sale' })).total).toBe(0)
    }))

  it('shows a member limited to another company none of it; a project-limited one none at all', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { id } = await queuedOne(w)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const projectOnly = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.vg.id],
      })
      for (const m of [parkviewOnly, projectOnly]) {
        const c = w.client(m.user).client.paystack
        expect(await c.unmatched({})).toMatchObject({ total: 0, items: [] })
        await expect(c.unmatchedItem({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('refuses a member without Finance view in words', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(w.client(w.ngozi.user).client.paystack.unmatched({})).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))
})

describe('another organization’s ids', T, () => {
  it('answer NOT_FOUND on all five procedures', () =>
    withRollback(async (tx) => {
      const mine = await world(tx)
      const theirs = await world(tx)
      const { id } = await queuedOne(theirs)
      const c = mine.client(mine.tunde.user).client.paystack
      await expect(c.unmatchedItem({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await c.unmatched({ entityId: theirs.victoria.id })).total).toBe(0)
      await expect(c.retryEvents({ entityId: theirs.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(c.payLink({ subscriptionId: theirs.adaezeSale })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        c.requery({ subscriptionId: theirs.adaezeSale, paidOn: TODAY }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        c.unmatchedItem({ id: '01940000-0000-7000-8000-000000000000' }),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('a webhook for A naming B’s buyer and account writes nothing into B', () =>
    withRollback(async (tx) => {
      const a = await world(tx)
      const b = await world(tx)
      // Paystack confirms a transfer naming B's buyer: A's lineage has no such account.
      const v = a.transfer('1000.00', { to: b.adaezeVa })
      const id = await a.store(v)
      expect(await processEvent(a.deps(a.answer(v)), a.org.id, id)).toBe('queued')
      expect(await unmatchedOf(tx, a.org.id)).toMatchObject([{ reason: 'unknown_account' }])
      expect(await paystackReceipts(tx, b.org.id)).toEqual([])
      expect(await unmatchedOf(tx, b.org.id)).toEqual([])
      const inB = await tx.execute(sql`select 1 from paystack_transactions
        where organization_id = ${b.org.id}`)
      expect(inB.rows).toEqual([])
    }))
})

describe('another organization’s checkout', T, () => {
  // Finance slice 12 PR 2 (decision 0091): a checkout is found only in the settling company's own
  // paystack_checkouts, so a payment confirmed under A's key naming B's checkout (its reference
  // and metadata) is A's not_from_vento, and B's checkout and books are untouched.
  it('a webhook for A naming B’s checkout writes nothing into B', () =>
    withRollback(async (tx) => {
      const a = await world(tx)
      const b = await world(tx)
      await payLinkOf(tx, b.org.id, b.adaezeSale)
      const [f] = await linkFactsBySales(tx, b.org.id, [b.adaezeSale])
      const made = await tx.execute<{ id: string; reference: string }>(sql`
        with n as (select uuidv7() as id)
        insert into paystack_checkouts (id, organization_id, entity_id, subscription_id, link_id,
          connection_id, account_ref, mode, reference, amount, expires_at, next_check_at)
        select n.id, ${b.org.id}, ${b.victoria.id}, ${b.adaezeSale}, ${f?.linkId}, ${b.live.id},
          ${b.live.account_ref}, ${b.live.mode}::paystack_mode, 'vnt-' || n.id::text, 1000,
          now() + interval '1 day', now() + interval '2 minutes'
        from n returning id, reference`)
      const theirs = made.rows[0]
      if (!theirs) throw new Error('no checkout')
      const v = a.transfer('1000.00', {
        reference: theirs.reference,
        channel: 'card',
        customerCode: 'CUS_card',
        receiverAccountNumber: null,
        metadata: { vento_checkout: theirs.id, vento_subscription: b.adaezeSale },
      })
      expect(await processEvent(a.deps(a.answer(v)), a.org.id, await a.store(v))).toBe('queued')
      expect(await unmatchedOf(tx, a.org.id)).toMatchObject([{ reason: 'not_from_vento' }])
      const k = await tx.execute<{ status: string }>(sql`select status::text as status
        from paystack_checkouts where organization_id = ${b.org.id} and id = ${theirs.id}`)
      expect(k.rows[0]?.status).toBe('open')
      expect(await paystackReceipts(tx, b.org.id)).toEqual([])
      const inB = await tx.execute(sql`select 1 from paystack_transactions
        where organization_id = ${b.org.id}`)
      expect(inB.rows).toEqual([])
    }))
})

describe('the card and Finance home', T, () => {
  it('show the last receipt, payments given up on, and the queue item', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('1000.00')
      await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))
      await queuedOne(w, '250000.00')
      const given = await w.store(w.transfer('5.00'))
      await tx.execute(sql`update provider_events set status = 'failed', attempts = 8
        where id = ${given}`)
      const client = w.client(w.tunde.user).client
      const card = (await client.paystack.companies({ entityId: w.victoria.id })).items[0]
      expect(card?.connection?.payments).toMatchObject({
        lastReceiptAt: new Date(v.paidAt ?? '').toISOString(),
        stuck: 1,
      })
      const home = await client.finance.home({})
      expect(home.unmatched).toEqual({ count: 1, naira: '250000.00' })
      expect((await client.finance.home({ projectId: w.vg.id })).unmatched).toBeUndefined()
    }))
})

describe('a Paystack receipt on the Receipts page', T, () => {
  it('reads Recorded by Paystack, with its reference and channel', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('1000.00')
      await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))
      const [r] = await paystackReceipts(tx, w.org.id)
      const receipts = w.client(w.tunde.user).client.finance.receipts
      const list = await receipts.list({})
      expect(list.items.find((i) => i.id === r?.id)?.paystack).toEqual({
        reference: v.reference,
        channel: 'dedicated_nuban',
        paidOn: TODAY,
        matchedBy: null,
      })
      const detail = await receipts.get({ id: r?.id ?? '' })
      expect(detail).toMatchObject({ recordedBy: 'paystack', recordedByName: 'Paystack' })
    }))
})
