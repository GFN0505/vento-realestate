import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { monthEndOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { auditsOf } from '../paystack.test-world'
import { processEvent } from './events'
import {
  eventOf,
  type MoneyWorld,
  moneyWorld,
  paystackReceipts,
  transactionsOf,
  unmatchedOf,
} from './money.test-world'

// Edges of kobo, matching, dates and repeats (plan §2 rules 1, 5–8, §9 "Settling").

const T = { timeout: 120_000 }

type Transfer = ReturnType<MoneyWorld['transfer']>

async function pay(w: MoneyWorld, v: Transfer, payload?: unknown) {
  return processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v, { payload }))
}

const receiptsOf = async (w: MoneyWorld) => paystackReceipts(w.tx, w.org.id)
const world = async (
  tx: Parameters<typeof moneyWorld>[0],
  o: Parameters<typeof moneyWorld>[1] = {},
) => ({ ...(await moneyWorld(tx, o)), tx })

const nobody = { customerCode: 'CUS_nobody', accountNumber: '9900000000' }

describe('kobo', T, () => {
  it.each(['0.01', '1000.07', '999999999999.99'])('receipts exactly ₦%s', (naira) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await pay(w, w.transfer(naira))).toBe('verified')
      expect((await receiptsOf(w)).map((r) => r.amount)).toEqual([naira])
      expect((await transactionsOf(tx, w.org.id))[0]?.amount).toBe(naira)
    }),
  )

  it('carries the odd kobo to the second sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const second = await w.sell('A-03', w.adaeze.id)
      await pay(w, w.transfer('25500000.01'))
      expect((await receiptsOf(w)).map((r) => [r.subscription_id, r.amount])).toEqual([
        [w.adaezeSale, '25500000.00'],
        [second, '0.01'],
      ])
    }))

  it('names a currency Vento keeps no books in with its thousands, in the audit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await pay(w, w.transfer('1000.00', { currency: 'GHS' }))
      const [audit] = await auditsOf(tx, w.org.id, 'finance.unmatched.queued')
      expect(audit?.targetLabel).toBe('GHS 1,000.00')
    }))
})

describe('matching', T, () => {
  it('finds the buyer by the receiving account number when Paystack sends no customer', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await pay(w, w.transfer('1000.00', { customerCode: null }))).toBe('verified')
      expect((await receiptsOf(w))[0]?.subscription_id).toBe(w.adaezeSale)
    }))

  it('falls back to the account number when the customer code is nobody’s', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await pay(w, w.transfer('1000.00', { customerCode: 'CUS_elsewhere' }))).toBe(
        'verified',
      )
      expect((await receiptsOf(w))[0]?.subscription_id).toBe(w.adaezeSale)
    }))

  it('still receipts into an account retired since', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update virtual_accounts set status = 'retired',
        retired_reason = 'account_changed', retired_at = now() where id = ${w.adaezeVa.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await pay(w, w.transfer('1000.00'))).toBe('verified')
    }))

  it('takes credit on a completed sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await pay(w, w.transfer('85000000.00'))
      expect(await w.status(w.adaezeSale)).toBe('completed')
      expect(await pay(w, w.transfer('1000.00'))).toBe('verified')
      expect((await receiptsOf(w)).map((r) => r.amount)).toEqual(['85000000.00', '1000.00'])
    }))

  it('queues a buyer whose only sale was cancelled, naming the buyer', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set status = 'cancelled'
        where id = ${w.adaezeSale}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await pay(w, w.transfer('1000.00'))).toBe('queued')
      expect(await unmatchedOf(tx, w.org.id)).toMatchObject([
        { reason: 'no_open_sale', contact_id: w.adaeze.id },
      ])
    }))

  it('keeps a reference longer than 80 characters on the transaction, not the receipt', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const reference = 'R'.repeat(200)
      expect(await pay(w, w.transfer('1000.00', { reference }))).toBe('verified')
      expect((await receiptsOf(w))[0]?.bank_reference).toBeNull()
      expect((await transactionsOf(tx, w.org.id))[0]?.reference).toBe(reference)
    }))

  it('receipts, posting nothing, before the books are started', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { started: false })
      expect(await pay(w, w.transfer('1000.00'))).toBe('verified')
      const links = await tx.execute(sql`select 1 from journal_entries
        where organization_id = ${w.org.id}`)
      expect(links.rows).toEqual([])
    }))
})

describe('the Lagos day decides', T, () => {
  async function reasonFor(paidAt: string, o: Parameters<typeof moneyWorld>[1]) {
    let reason = 'receipted'
    await withRollback(async (tx) => {
      const w = await world(tx, o)
      await pay(w, w.transfer('1000.00', { paidAt }))
      reason = (await unmatchedOf(tx, w.org.id))[0]?.reason ?? reason
    })
    return reason
  }
  const start = addDays(TODAY, -100)
  const locked = monthEndOf(addDays(TODAY, -45))

  // The sale was made today, so a day the books do take reads `no_open_sale`.
  it('22:59 UTC on the start date is before the start; 23:00 is the next day', async () => {
    const o = { startOn: start }
    expect(await reasonFor(`${start}T22:59:59.000Z`, o)).toBe('before_books_start')
    expect(await reasonFor(`${start}T23:00:00.000Z`, o)).toBe('no_open_sale')
  })

  it('22:59 UTC on the last locked day is locked; 23:00 is open', async () => {
    const o = { startOn: start, lockedThrough: locked }
    expect(await reasonFor(`${locked}T22:59:59.000Z`, o)).toBe('books_locked')
    expect(await reasonFor(`${locked}T23:00:00.000Z`, o)).toBe('no_open_sale')
  })

  it('23:00 UTC the day before the sale is the sale’s own day: receipted', async () => {
    expect(await reasonFor(`${addDays(TODAY, -1)}T23:00:00.000Z`, {})).toBe('receipted')
  })
})

describe('repeats', T, () => {
  it('leaves a second event of a queued reference as one row, marked queued', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('1000.00', { to: nobody })
      await pay(w, v)
      // The same reference again under an id of its own (stored as another delivery would be).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`delete from provider_events where organization_id = ${w.org.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const again = await w.store(v)
      expect(await processEvent(w.deps(w.answerBy()), w.org.id, again)).toBe('queued')
      expect(await eventOf(tx, again)).toMatchObject({ status: 'queued' })
      expect(await unmatchedOf(tx, w.org.id)).toHaveLength(1)
    }))

  it('settles the same reference once in each of two organizations', () =>
    withRollback(async (tx) => {
      const a = await world(tx)
      const b = await world(tx)
      await pay(a, a.transfer('1000.00', { reference: 'SAME-REF' }))
      await pay(b, b.transfer('2000.00', { reference: 'SAME-REF' }))
      expect((await receiptsOf(a)).map((r) => r.amount)).toEqual(['1000.00'])
      expect((await receiptsOf(b)).map((r) => r.amount)).toEqual(['2000.00'])
    }))

  it('will not process another organization’s event under this one', () =>
    withRollback(async (tx) => {
      const a = await world(tx)
      const b = await world(tx)
      const id = await b.store(b.transfer('1000.00'))
      expect(await processEvent(a.deps(a.answerBy()), a.org.id, id)).toBe('skipped')
      expect(await eventOf(tx, id)).toMatchObject({ status: 'received', attempts: 0 })
    }))
})
