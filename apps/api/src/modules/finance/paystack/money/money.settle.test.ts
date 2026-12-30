import { addDays, toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { booksSettings } from '@/db/schema'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { ledgerOf, monthEndOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady, startBooks } from '@/test/factories'
import { auditsOf } from '../paystack.test-world'
import { MAX_TRIES, processDueEvents, processEvent } from './events'
import {
  eventOf,
  type MoneyWorld,
  moneyWorld,
  paidAtOn,
  paystackReceipts,
  transactionsOf,
  unmatchedOf,
} from './money.test-world'
import { unmatchedItem } from './read-unmatched'
import { retryEvents } from './retry-events'
import { settleReference } from './settle'

// Settling Paystack money (Finance slice 12 plan §9 "Settling"): a stored `charge.success` is
// verified with (scripted) Paystack and becomes receipts into the company's gateway, one per sale
// reached, or one row in Unmatched money in with its reason, posted to suspense. Through the real
// services; Paystack's answers are scripted so each test names what Paystack confirmed.

const T = { timeout: 120_000 }

async function settle(w: MoneyWorld, transport: ReturnType<MoneyWorld['answer']>, id: string) {
  return processEvent(w.deps(transport), w.org.id, id)
}

async function balance(tx: DbOrTx, subscriptionId: string) {
  const r = await tx.execute<{ received: string }>(sql`select coalesce(sum(amount), 0)::text as
    received from receipts where subscription_id = ${subscriptionId} and status = 'recorded'`)
  return r.rows[0]?.received ?? '0'
}

describe('a transfer to a buyer’s own account', T, () => {
  it('becomes one receipt into the gateway, posted, audited by System, then emailed', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('25500000.00')
      const id = await w.store(v)
      expect(await settle(w, w.answer(v), id)).toBe('verified')
      const [r, ...more] = await paystackReceipts(tx, w.org.id)
      expect(more).toEqual([])
      expect(r).toMatchObject({
        subscription_id: w.adaezeSale,
        amount: '25500000.00',
        method: 'bank_transfer',
        status: 'recorded',
        collection_account_id: w.live.gateway_account_id,
        bank_reference: v.reference,
        recorded_by_user_id: null,
        recorded_by_name: 'Paystack',
      })
      const [t] = await transactionsOf(tx, w.org.id)
      expect(t).toMatchObject({
        reference: v.reference,
        outcome: 'receipted',
        amount: '25500000.00',
      })
      const entries = (await ledgerOf(tx, w.org.id)).filter((e) => e.key === 'receipt:recorded')
      expect(entries).toHaveLength(1)
      expect(entries[0]?.lines).toEqual([
        expect.stringMatching(/^Dr 1180-\d+ 25500000\.00$/),
        'Cr 2200 25500000.00',
      ])
      expect(entries[0]?.rows[0]?.collection_account_id).toBe(w.live.gateway_account_id)
      const [audit] = await auditsOf(tx, w.org.id, 'finance.receipt.recorded')
      expect(audit).toMatchObject({ actorUserId: null, actorName: 'System' })
      expect(audit?.metadata).toMatchObject({ reference: v.reference, channel: 'dedicated_nuban' })
      expect(await eventOf(tx, id)).toMatchObject({ status: 'verified', error: null })
      const pdf = await tx.execute<{ pdf_file_id: string | null; emailed_at: string | null }>(
        sql`select pdf_file_id, emailed_at::text as emailed_at from receipts where id = ${r?.id}`,
      )
      expect(pdf.rows[0]?.pdf_file_id).not.toBeNull()
      expect(w.mailer.messages.filter((m) => m.tag === 'receipt')).toHaveLength(1)
    }))

  it('spreads over two sales, oldest due first: two receipts, one transaction', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const second = await w.sell('A-03', w.adaeze.id)
      const v = w.transfer('51000000.00')
      expect(await settle(w, w.answer(v), await w.store(v))).toBe('verified')
      const receipts = await paystackReceipts(tx, w.org.id)
      expect(receipts.map((r) => [r.subscription_id, r.amount])).toEqual([
        [w.adaezeSale, '25500000.00'],
        [second, '25500000.00'],
      ])
      expect(new Set(receipts.map((r) => r.paystack_transaction_id)).size).toBe(1)
      expect(await transactionsOf(tx, w.org.id)).toHaveLength(1)
    }))

  it('keeps what is left after every row as credit on the last sale reached', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('85000000.01')
      expect(await settle(w, w.answer(v), await w.store(v))).toBe('verified')
      const [r] = await paystackReceipts(tx, w.org.id)
      expect(r?.amount).toBe('85000000.01')
      const snap = await tx.execute<{ credit: string }>(
        sql`select snapshot->>'credit' as credit from receipts where id = ${r?.id}`,
      )
      expect(snap.rows[0]?.credit).toBe('0.01')
      expect(await balance(tx, w.adaezeSale)).toBe('85000000.01')
    }))

  it('activates an offered sale whose buyer’s KYC is verified', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      expect(await w.status(w.adaezeSale)).toBe('offered')
      const v = w.transfer('25500000.00')
      await settle(w, w.answer(v), await w.store(v))
      expect(await w.status(w.adaezeSale)).toBe('active')
    }))

  it('credits what the buyer meant to pay when Paystack added its charge (owner Q1)', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00', {
        amountKobo: toKobo('1015.00'),
        requestedAmountKobo: toKobo('1000.00'),
      })
      await settle(w, w.answer(v), await w.store(v))
      const [r] = await paystackReceipts(tx, w.org.id)
      expect(r?.amount).toBe('1000.00')
      const t = await tx.execute(sql`select amount::text as amount,
        charged_amount::text as charged, asked_amount::text as asked
        from paystack_transactions where organization_id = ${w.org.id}`)
      expect(t.rows[0]).toEqual({ amount: '1000.00', charged: '1015.00', asked: '1000.00' })
    }))

  it('verifies a reference Paystack does not know by the event’s id', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const p = scriptedGateway({
        verifyTransaction: [paystackFailure('not_found', 404)],
        fetchTransaction: [paystackOk(v)],
      })
      expect(await settle(w, p, await w.store(v))).toBe('verified')
      expect(p.calls.map((c) => [c.method, c.args[0]])).toEqual([
        ['verifyTransaction', v.reference],
        ['fetchTransaction', v.id],
      ])
    }))
})

describe('money Vento can’t place for certain', T, () => {
  async function queued(
    w: MoneyWorld,
    v: ReturnType<MoneyWorld['transfer']>,
    o: { payload?: unknown; rows?: number } = {},
  ) {
    const id = await w.store(v, o)
    expect(await settle(w, w.answer(v), id)).toBe('queued')
    expect(await eventOf(w.tx, id)).toMatchObject({ status: 'queued' })
    expect(await paystackReceipts(w.tx, w.org.id)).toEqual([])
    const rows = await unmatchedOf(w.tx, w.org.id)
    expect(rows).toHaveLength(o.rows ?? 1)
    return rows[0]
  }

  const suspense = async (w: MoneyWorld) =>
    (await ledgerOf(w.tx, w.org.id)).filter((e) => e.key === 'unmatched_money:received')

  const unmatchedLinks = async (w: MoneyWorld) =>
    (
      await w.tx.execute<{ outcome: string }>(sql`select outcome::text as outcome
        from posting_links where organization_id = ${w.org.id}
          and source_type = 'unmatched_money'`)
    ).rows.map((r) => r.outcome)

  /** The books started on `startOn` with no covered links written (the catch-up decides). */
  async function startBooksUncovered(tx: DbOrTx, w: MoneyWorld, startOn: string) {
    await ledgerReady(tx, w.org)
    const values = { ledgerStartOn: startOn, openingSentAt: new Date(), startedAt: new Date() }
    await tx
      .insert(booksSettings)
      .values({ organizationId: w.org.id, entityId: w.victoria.id, ...values })
      .onConflictDoUpdate({
        target: [booksSettings.organizationId, booksSettings.entityId],
        set: values,
      })
  }

  it('an account that is no buyer’s: queued, posted Dr gateway / Cr suspense', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('500000.00', {
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      expect(await queued(w, v)).toMatchObject({
        reason: 'unknown_account',
        amount: '500000.00',
        contact_id: null,
        payer: 'ADAEZE OKONKWO',
      })
      const [e] = await suspense(w)
      expect(e?.lines).toEqual([
        expect.stringMatching(/^Dr 1180-\d+ 500000\.00$/),
        'Cr 2290 500000.00',
      ])
      expect(e?.entryDate).toBe(TODAY)
      expect(e?.postedBy).toBeNull()
      const [audit] = await auditsOf(tx, w.org.id, 'finance.unmatched.queued')
      expect(JSON.stringify(audit)).not.toContain('ADAEZE')
    }))

  it('a card payment that didn’t start from a Vento link', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('10000.00', { channel: 'card', receiverAccountNumber: null })
      expect(await queued(w, v)).toMatchObject({ reason: 'not_from_vento' })
    }))

  it('metadata naming a checkout on a reference not ours is checkout_mismatch', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('10000.00', {
        channel: 'card',
        metadata: { vento_checkout: '01900000-0000-7000-8000-000000000000' },
      })
      expect(await queued(w, v)).toMatchObject({ reason: 'checkout_mismatch' })
    }))

  it('dollars: queued with no posting (the gateway is naira and there is no rate)', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('100.00', { currency: 'USD' })
      expect(await queued(w, v)).toMatchObject({
        reason: 'currency_not_ngn',
        currency: 'USD',
        contact_id: w.adaeze.id,
      })
      expect(await suspense(w)).toEqual([])
      const link = await tx.execute<{ outcome: string }>(sql`select outcome::text as outcome
        from posting_links where organization_id = ${w.org.id} and source_type = 'unmatched_money'`)
      expect(link.rows).toEqual([{ outcome: 'empty' }])
    }))

  it('an amount that differs from the one Paystack signed', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('25500000.00')
      const payload = {
        event: 'charge.success',
        data: {
          id: Number(v.id),
          reference: v.reference,
          amount: Number(toKobo('255000.00')),
          customer: { customer_code: v.customerCode },
        },
      }
      expect(await queued(w, v, { payload })).toMatchObject({
        reason: 'amount_differs',
        contact_id: w.adaeze.id,
      })
    }))

  it('a buyer with no open sale on the day they paid, naming the buyer', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      // Paid the day before the sale was made: no sale of hers took money that day.
      const v = w.transfer('1000.00', { paidAt: paidAtOn(addDays(TODAY, -1)) })
      expect(await queued(w, v)).toMatchObject({ reason: 'no_open_sale', contact_id: w.adaeze.id })
    }))

  it('a locked month: queued whatever the sales, posted on the first open day', () =>
    withRollback(async (tx) => {
      const startOn = addDays(TODAY, -100)
      const lockedThrough = monthEndOf(addDays(TODAY, -45))
      const w = { ...(await moneyWorld(tx, { startOn, lockedThrough })), tx }
      const paidOn = addDays(lockedThrough, -3)
      const v = w.transfer('1000.00', { paidAt: paidAtOn(paidOn) })
      expect(await queued(w, v)).toMatchObject({ reason: 'books_locked', received_on: paidOn })
      const [e] = await suspense(w)
      expect(e?.entryDate).toBe(addDays(lockedThrough, 1))
    }))

  it('paid on the books’ start date: inside the opening balances, covered with no entry', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('1000.00', { paidAt: paidAtOn(w.startOn) })
      expect(await queued(w, v)).toMatchObject({ reason: 'before_books_start' })
      expect(await suspense(w)).toEqual([])
      expect(await unmatchedLinks(w)).toEqual(['covered'])
    }))

  it('an unknown account paid before the start is covered too, and says so', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx)), tx }
      const v = w.transfer('1000.00', {
        paidAt: paidAtOn(addDays(w.startOn, -2)),
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      const row = await queued(w, v)
      expect(row).toMatchObject({ reason: 'unknown_account' })
      expect(await suspense(w)).toEqual([])
      expect(await unmatchedLinks(w)).toEqual(['covered'])
      const item = await unmatchedItem(w.ctx.tunde, String(row?.id))
      expect(item.posted).toBeNull()
      expect(item.whatToDo).toContain("It's in the opening balances already")
    }))

  it('before the books start: nothing posted until the catch-up', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx, { started: false })), tx }
      const v = w.transfer('1000.00', {
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      expect(await queued(w, v)).toMatchObject({ reason: 'unknown_account' })
      expect(await suspense(w)).toEqual([])
      const links = await tx.execute(sql`select 1 from posting_links
        where organization_id = ${w.org.id} and source_type = 'unmatched_money'`)
      expect(links.rows).toEqual([])
    }))

  it('the books’ start covers it when paid on or before the start; the catch-up posts none', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx, { started: false })), tx }
      const v = w.transfer('1000.00', {
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      await queued(w, v)
      await startBooks(tx, w.org, w.victoria.id, { startOn: TODAY })
      expect(await unmatchedLinks(w)).toEqual(['covered'])
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ posted: 0 })
      expect(await suspense(w)).toEqual([])
    }))

  it('the catch-up covers a pre-start row the start missed, and posts one paid after it', () =>
    withRollback(async (tx) => {
      const w = { ...(await moneyWorld(tx, { started: false })), tx }
      const nobody = { customerCode: 'CUS_nobody', accountNumber: '9900000000' }
      await queued(w, w.transfer('1000.00', { paidAt: paidAtOn(addDays(TODAY, -2)), to: nobody }))
      await queued(w, w.transfer('2000.00', { to: nobody }), { rows: 2 })
      // The books row as the start writes it, without the covered links (a start before slice
      // 12's cover kind): the catch-up alone decides.
      await startBooksUncovered(tx, w, addDays(TODAY, -1))
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
      expect((await unmatchedLinks(w)).sort()).toEqual(['covered', 'posted'])
      const entries = await suspense(w)
      expect(entries).toHaveLength(1)
      expect(entries[0]?.lines).toContain('Cr 2290 2000.00')
    }))
})

describe('events Vento doesn’t act on', T, () => {
  it('a non-charge event is ignored with no call to Paystack', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v, { event: 'dedicatedaccount.assign.success' })
      const p = scriptedGateway()
      expect(await settle(w, p, id)).toBe('ignored')
      expect(p.calls).toEqual([])
      expect(await eventOf(tx, id)).toMatchObject({ status: 'ignored', error: 'not_acted_on' })
    }))

  it('abandoned, another mode’s money, and test money where live keys are on', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const cases = [
        { v: w.transfer('1000.00', { status: 'abandoned' }), why: 'abandoned', live: false },
        { v: w.transfer('1000.00', { domain: 'live' }), why: 'mode_differs', live: false },
        { v: w.transfer('1000.00'), why: 'test_payment', live: true },
      ]
      for (const c of cases) {
        const id = await w.store(c.v)
        expect(await processEvent(w.deps(w.answer(c.v), { liveKeys: c.live }), w.org.id, id)).toBe(
          'ignored',
        )
        expect(await eventOf(tx, id)).toMatchObject({ status: 'ignored', error: c.why })
      }
      expect(await transactionsOf(tx, w.org.id)).toEqual([])
    }))

  it('an ignored event first, then the charge: the charge still settles (out of order)', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const first = await w.store(v, { event: 'charge.dispute.create' })
      expect(await settle(w, scriptedGateway(), first)).toBe('ignored')
      expect(await settle(w, w.answer(v), await w.store(v))).toBe('verified')
      expect(await paystackReceipts(tx, w.org.id)).toHaveLength(1)
    }))

  it('the same reference settled again is a no-op, with no call to Paystack', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      await settle(w, w.answer(v), await w.store(v))
      // Another path (the pay page's callback, Requery) reaching the same reference.
      const p = scriptedGateway()
      const again = await settleReference(w.deps(p), { ...w.lineage, reference: v.reference })
      expect(again).toMatchObject({ kind: 'receipted', fresh: false })
      expect(p.calls).toEqual([])
      expect(await paystackReceipts(tx, w.org.id)).toHaveLength(1)
      expect(w.mailer.messages.filter((m) => m.tag === 'receipt')).toHaveLength(1)
    }))
})

describe('retries', T, () => {
  it('backs off after Paystack is down, gives up after 8 tries, and Try again re-queues', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v)
      const down = scriptedGateway()
      for (let i = 0; i < MAX_TRIES; i++)
        down.push('verifyTransaction', paystackFailure('unavailable', 503))
      expect(await settle(w, down, id)).toBe('failed')
      const once = await eventOf(tx, id)
      expect(once).toMatchObject({ status: 'failed', attempts: 1, error: 'unavailable' })
      expect(once.next_attempt_at).not.toBeNull()
      for (let i = 2; i <= MAX_TRIES; i++) {
        await tx.execute(sql`update provider_events set next_attempt_at = now() where id = ${id}`)
        expect(await settle(w, down, id)).toBe('failed')
      }
      expect(await eventOf(tx, id)).toMatchObject({
        status: 'failed',
        attempts: MAX_TRIES,
        next_attempt_at: null,
      })
      // Given up: nothing claims it.
      expect(await settle(w, down, id)).toBe('skipped')
      const ctx = w.ctx.tunde
      expect(await retryEvents(ctx, { entityId: w.victoria.id })).toMatchObject({ queued: 1 })
      expect(await eventOf(tx, id)).toMatchObject({ status: 'failed', attempts: 0 })
      expect(await settle(w, w.answer(v), id)).toBe('verified')
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.events_retried')
      expect(audit?.metadata).toMatchObject({ queued: 1 })
    }))

  it('Try again with nothing given up is refused in words', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await expect(retryEvents(w.ctx.tunde, { entityId: w.victoria.id })).rejects.toMatchObject({
        message: 'Every payment has been checked with Paystack.',
      })
    }))

  it('a 401 flags the live connection key_rejected and the event backs off', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v)
      const p = scriptedGateway({ verifyTransaction: [paystackFailure('rejected', 401)] })
      expect(await settle(w, p, id)).toBe('failed')
      const c = await tx.execute<{ flag: string | null }>(sql`select flag::text as flag
        from paystack_connections where id = ${w.live.id}`)
      expect(c.rows[0]?.flag).toBe('key_rejected')
      expect(await eventOf(tx, id)).toMatchObject({ status: 'failed', error: 'rejected' })
    }))

  it('the sweep leaves a fresh event to the follow-up for 30 seconds', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v)
      const p = scriptedGateway()
      const out = await processDueEvents(w.deps(p), { scope: { organizationId: w.org.id } })
      expect(out).toMatchObject({ verified: 0, failed: 0 })
      expect(await eventOf(tx, id)).toMatchObject({ status: 'received', attempts: 0 })
    }))
})
