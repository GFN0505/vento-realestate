import { addDays } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { receipts, subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc } from '@/test/factories'
import { receiptsWorld } from './receipts.test-world'

// The AML hold beyond one large receipt (owner 13 Dec 2026): the buyer's same-day cash adding up
// to the limit (structuring), foreign cash measured at the higher rate and held when its rate is
// far from the sale's, plus the record sheet's idempotency key and an amount too large in naira.

type W = Awaited<ReturnType<typeof receiptsWorld>>

/** The violated constraint of a database error (drizzle wraps the driver's in `cause`). */
const constraintOf = (e: unknown) => {
  const err = e as { constraint?: string; cause?: { constraint?: string } } | null
  return err?.cause?.constraint ?? err?.constraint ?? null
}

/** Moves an offer's dates back so receipts can be dated before today (test-only shortcut). */
async function backDate(w: W, sub: string, days: number) {
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx
    .update(subscriptions)
    .set({ subscribedOn: addDays(TODAY, -days) })
    .where(eq(subscriptions.id, sub))
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

const cash = (reference: string, receivedOn = TODAY) => ({
  method: 'cash' as const,
  reference,
  receivedOn,
})

describe('same-day cash adding up to the limit (structuring)', () => {
  it('holds the second of two cash receipts of 0.6 × the limit on one day', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const first = await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-1'))
      expect(first.held).toBe(false)
      const second = await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-2'))
      expect(second).toMatchObject({ held: true, emailed: 'skipped' })
      expect(second.receipt.held?.reason).toBe('structuring')
      const [row] = await tx.select().from(receipts).where(eq(receipts.id, second.receipt.id))
      expect(row?.holdReason).toBe('structuring')
    }))

  it('leaves out a reversed receipt', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const first = await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-1'))
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: first.receipt.id,
        reason: 'wrong_amount',
        note: 'Counted twice',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'approve',
      })
      const second = await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-2'))
      expect(second.held).toBe(false)
    }))

  it('leaves out cash received on another day', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await backDate(w, sub, 3)
      await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-1', addDays(TODAY, -1)))
      const today = await w.record(w.tunde.user, sub, '3000000.00', cash('CASH-2'))
      expect(today.held).toBe(false)
    }))

  it('uses the company limit for a company buyer', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const ebube = await createBuyer(tx, w.org, {
        name: 'Ebube Holdings Ltd',
        kind: 'company',
        email: 'accounts@ebube.example.com',
      })
      await createKyc(tx, w.org, ebube, { savedBy: w.grace.user, status: 'verified' })
      const sub = await w.offer('A-02', ebube.id)
      // 0.6 × ₦10m twice: ₦6m alone would hold a person, not a company.
      expect((await w.record(w.tunde.user, sub, '6000000.00', cash('CASH-1'))).held).toBe(false)
      const second = await w.record(w.tunde.user, sub, '6000000.00', cash('CASH-2'))
      expect(second.receipt.held?.reason).toBe('structuring')
    }))
})

describe('foreign cash', () => {
  const usd = (w: W, rate: string) => ({
    method: 'cash' as const,
    currency: 'USD' as const,
    account: w.vgUsd,
    fx: { rate, source: 'manual' as const, date: TODAY },
  })

  it('holds USD cash typed at a rate of 1, whatever the naira it would show', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1500', currency: 'USD' } })
      const out = await w.record(w.tunde.user, sub, '1000.00', { ...usd(w, '1'), reference: 'U1' })
      expect(out).toMatchObject({ held: true })
      expect(out.receipt).toMatchObject({ amountNgn: '1000.00', held: { reason: 'fx_rate' } })
    }))

  it('measures the limit at the higher rate, so a low rate cannot slip cash under it', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1500', currency: 'USD' } })
      // $4,000 × ₦1,500 = ₦6m: at the limit whatever was typed.
      const out = await w.record(w.tunde.user, sub, '4000.00', { ...usd(w, '1'), reference: 'U2' })
      expect(out.receipt.held?.reason).toBe('cash_limit')
    }))

  it('records USD cash at a rate within the tolerance and under the limit', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1500', currency: 'USD' } })
      const out = await w.record(w.tunde.user, sub, '1000.00', {
        ...usd(w, '1530'),
        reference: 'U3',
      })
      expect(out).toMatchObject({ held: false, receipt: { amountNgn: '1530000.00' } })
    }))

  it('refuses an amount too large to keep in naira, without a server error', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1500', currency: 'USD' } })
      await expect(
        w.record(w.tunde.user, sub, '999999999999.00', {
          currency: 'USD',
          account: w.vgUsd,
          method: 'foreign_transfer',
          fx: { rate: '1500', source: 'manual', date: TODAY },
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'amount_too_large' } })
    }))
})

describe('the record sheet’s request key', () => {
  it('returns the first receipt for a repeat, records nothing more and sends no second email', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const key = '01937c1e-0000-7000-8000-00000000abcd'
      const input = await w.input(sub, '1000000.00', { requestKey: key })
      const { client, mailer } = w.client(w.tunde.user)
      const first = await client.finance.receipts.record(input)
      const again = await client.finance.receipts.record(input)
      expect(again.receipt.id).toBe(first.receipt.id)
      expect(again).toMatchObject({ emailed: 'skipped', credit: '0.00' })
      expect(mailer.messages).toHaveLength(1)
      expect(await tx.select().from(receipts).where(eq(receipts.subscriptionId, sub))).toHaveLength(
        1,
      )
      const other = await w.offer('A-03', w.chidi.id)
      await expect(
        client.finance.receipts.record(await w.input(other, '5.00', { requestKey: key })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'request_key_reused' } })
    }))

  it('refuses the key for different money on the same subscription: amount, account or day', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const key = '01937c1e-0000-7000-8000-00000000abce'
      const { client } = w.client(w.tunde.user)
      await client.finance.receipts.record(await w.input(sub, '1000000.00', { requestKey: key }))
      const reused = { code: 'CONFLICT', data: { reason: 'request_key_reused' } }
      for (const changed of [
        await w.input(sub, '1000001.00', { requestKey: key }),
        await w.input(sub, '1000000.00', { requestKey: key, receivedOn: '2026-12-01' }),
      ]) {
        await expect(client.finance.receipts.record(changed)).rejects.toMatchObject(reused)
      }
      expect(await tx.select().from(receipts).where(eq(receipts.subscriptionId, sub))).toHaveLength(
        1,
      )
    }))
})

describe('the receipt guards', () => {
  it('sets reversed_at exactly when a receipt is reversed', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000.00')
      for (const set of [sql`status = 'reversed', reversed_at = null`, sql`reversed_at = now()`]) {
        await tx.execute(sql`savepoint g`)
        // Past the triggers, so only the check constraint stands in the way.
        await tx.execute(sql`set local session_replication_role = replica`)
        const failed = await tx
          .execute(sql`update receipts set ${set} where id = ${r.receipt.id}`)
          .then(
            () => null,
            (e: unknown) => e,
          )
        await tx.execute(sql`rollback to savepoint g`)
        expect(constraintOf(failed)).toBe('receipts_reversed_at')
      }
    }))
})
