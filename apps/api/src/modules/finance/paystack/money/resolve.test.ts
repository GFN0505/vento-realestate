import { addDays, Decimal, sumMoney } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { auditsOf } from '../paystack.test-world'
import { paidAtOn } from './money.test-world'
import { type ResolveWorld, resolveWorld } from './resolve.test-world'

// Match and issue receipt (Finance slice 13 plan §9 "Resolve", decision 0093): a row in Unmatched
// money in becomes an ordinary receipt on one sale, into the row's gateway, recorded by the person
// who matched it, posted Dr suspense (or opening balance equity) / Cr buyer money held, with the
// row resolved in the same transaction and the receipt emailed after commit. Through the real
// procedures (permissions, scope, the feature gate); Paystack is scripted.

const T = { timeout: 120_000 }

const entriesOf = async (w: ResolveWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id, w.victoria.id)).filter((e) => e.key === key)

async function receiptRow(w: ResolveWorld, id: string) {
  const r = await w.tx.execute<{
    subscription_id: string
    amount: string
    received_on: string
    collection_account_id: string
    recorded_by_user_id: string | null
    unmatched_money_id: string | null
    paystack_transaction_id: string | null
    recorded_by_name: string
    method: string
  }>(sql`select subscription_id, amount::text as amount, received_on::text as received_on,
      collection_account_id, recorded_by_user_id, unmatched_money_id, paystack_transaction_id,
      snapshot->>'recordedByName' as recorded_by_name, method::text as method
    from receipts where id = ${id}`)
  return r.rows[0]
}

describe('Match and issue receipt', T, () => {
  it('turns unknown-account money into a receipt from suspense, recorded by the matcher', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('2479167.00')
      expect(await w.balance('2290')).toBe('-2479167.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ receivedOn: TODAY, paidOn: TODAY, postsFrom: 'suspense' })
      expect(sumMoney([...p.lines.map((l) => l.amount), p.credit])).toBe('2479167.00')

      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(out.emailTo).toMatch(/^a••••@/)
      expect(await receiptRow(w, out.receipt.id)).toMatchObject({
        subscription_id: w.adaezeSale,
        amount: '2479167.00',
        received_on: TODAY,
        collection_account_id: w.live.gateway_account_id,
        recorded_by_user_id: w.tunde.user.id,
        recorded_by_name: 'Tunde Ola',
        unmatched_money_id: q.id,
        paystack_transaction_id: q.transactionId,
        method: 'bank_transfer',
      })
      expect(await w.row(q.id)).toMatchObject({
        status: 'resolved',
        resolved_receipt_id: out.receipt.id,
        resolved_by_user_id: w.tunde.user.id,
      })
      const [entry, ...more] = await entriesOf(w, 'receipt:recorded')
      expect(more).toEqual([])
      expect(entry?.lines).toEqual(['Dr 2290 2479167.00', 'Cr 2200 2479167.00'])
      expect(entry?.postedBy).toBe(w.tunde.user.id)
      expect(await w.balance('2290')).toBe('0.00')
      const checks = await w.checks()
      expect(checks.unmatched).toMatchObject({ state: 'done', count: 0 })
      expect(checks.suspense).toMatchObject({ state: 'done' })
      expect(checks.clearing).toMatchObject({ state: 'done' })
      expect(w.sent.filter((m) => m.tag === 'receipt')).toHaveLength(1)
      const [audit] = await auditsOf(tx, w.org.id, 'finance.unmatched.resolved')
      expect(audit).toMatchObject({ actorUserId: w.tunde.user.id })
      expect(JSON.stringify(audit)).not.toContain('ADAEZE')
      const listed = await w.paystack(w.tunde.user).unmatched({ status: 'resolved' })
      expect(listed.items[0]).toMatchObject({
        id: q.id,
        status: 'resolved',
        resolved: { by: 'Tunde Ola', receipt: { id: out.receipt.id, number: out.receipt.number } },
      })
    }))

  it('keeps anything beyond the sale’s balance as credit on that sale', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('90000000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(new Decimal(p.credit).gt(0)).toBe(true)
      expect(sumMoney([...p.lines.map((l) => l.amount), p.credit])).toBe('90000000.00')
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const r = await tx.execute<{ s: string }>(sql`select coalesce(sum(amount), 0)::text as s
        from receipt_allocations where receipt_id = ${out.receipt.id}`)
      expect(sumMoney([r.rows[0]?.s ?? '0', p.credit])).toBe('90000000.00')
    }))

  it('matches a closed sale’s money to the buyer’s other sale', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const other = await w.sell('C-01', w.adaeze.id)
      const q = await w.queueUnknown('1000000.00')
      // The row names Adaeze's first sale, which was since cancelled (raw: the ending's own flow
      // is Sales' and tested there).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update unmatched_money set reason = 'sale_closed',
        contact_id = ${w.adaeze.id}, subscription_id = ${w.adaezeSale} where id = ${q.id}`)
      await tx.execute(
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.preview(w.tunde.user, q.id, w.adaezeSale)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'subscription_closed' },
      })
      const out = await w.match(w.tunde.user, q.id, other)
      expect((await receiptRow(w, out.receipt.id))?.subscription_id).toBe(other)
    }))

  it('debits opening balance equity for money paid on or before the start, dated after it', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('500000.00', { paidAt: paidAtOn(w.startOn) })
      expect(await w.balance('2290')).toBe('0.00')
      // The sale began today, so the receipt is dated today; a sale older than the start would
      // date it the day after the start.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set subscribed_on = ${addDays(w.startOn, -10)}
        where id = ${w.adaezeSale}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ postsFrom: 'opening_equity', receivedOn: addDays(w.startOn, 1) })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      const [entry] = await entriesOf(w, 'receipt:recorded')
      expect(entry?.lines).toEqual(['Dr 3200 500000.00', 'Cr 2200 500000.00'])
      expect(entry?.entryDate).toBe(addDays(w.startOn, 1))
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('dates money paid in a locked month on the first open day', () =>
    withRollback(async (tx) => {
      const thisMonth = `${TODAY.slice(0, 7)}-01`
      const lastMonthEnd = addDays(thisMonth, -1)
      const startOn = addDays(`${lastMonthEnd.slice(0, 7)}-01`, -1)
      const w = { ...(await resolveWorld(tx, { startOn, lockedThrough: lastMonthEnd })), tx }
      const q = await w.queueUnknown('750000.00', { paidAt: paidAtOn(lastMonthEnd) })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set subscribed_on = ${startOn}
        where id = ${w.adaezeSale}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p).toMatchObject({ receivedOn: thisMonth, paidOn: lastMonthEnd })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      const [entry] = await entriesOf(w, 'receipt:recorded')
      expect(entry).toMatchObject({ entryDate: thisMonth })
      expect(entry?.lines[0]).toBe('Dr 2290 750000.00')
    }))

  it('before the books start: matched now, and the catch-up posts the row before the receipt', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx, { started: false })), tx }
      const q = await w.queueUnknown('300000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      expect(p.postsFrom).toBe('later')
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(await ledgerOf(tx, w.org.id, w.victoria.id)).toEqual([])
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(TODAY, -1) })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
      const keys = (await ledgerOf(tx, w.org.id, w.victoria.id)).map((e) => e.key)
      expect(keys.indexOf('unmatched_money:received')).toBeLessThan(
        keys.indexOf('receipt:recorded'),
      )
      const [entry] = await entriesOf(w, 'receipt:recorded')
      expect(entry?.lines).toEqual(['Dr 2290 300000.00', 'Cr 2200 300000.00'])
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('refuses a stale allocation with allocation_changed, and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      // Leaves ₦500,000 to pay, so the ₦1m now leaves credit: another allocation.
      await w.receipted('84500000.00')
      await expect(
        w.paystack(w.tunde.user).resolveUnmatched({
          id: q.id,
          subscriptionId: w.adaezeSale,
          expectedAllocation: p.digest,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'allocation_changed' } })
      expect((await w.row(q.id)).status).toBe('open')
    }))

  it('refuses a row already matched, naming who matched it and the sale', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const again = w.paystack(w.aisha.user).resolveUnmatched({
        id: q.id,
        subscriptionId: w.adaezeSale,
        expectedAllocation: p.digest,
      })
      await expect(again).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'unmatched_not_open' },
        message: expect.stringMatching(/^Tunde Ola matched this to SUB-\d+ at \d\d:\d\d\.$/),
      })
      const n = await tx.execute(sql`select 1 from receipts where unmatched_money_id = ${q.id}`)
      expect(n.rows).toHaveLength(1)
      expect(out.receipt.number).toMatch(/^RCT-/)
    }))

  it('gives NOT_FOUND for a sale in another company of the organization', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      // A copy of a sale, in Parkview (test-only: the copy skips the triggers).
      await w.openSales([w.chidi.id], w.parkview.id)
      const found = await tx.execute<{ id: string }>(sql`select id from subscriptions
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id} limit 1`)
      const parkviewSale = found.rows[0]?.id
      if (!parkviewSale) throw new Error('no Parkview sale')
      const q = await w.queueUnknown('1000000.00')
      await expect(w.preview(w.tunde.user, q.id, parkviewSale)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(w.match(w.tunde.user, q.id, parkviewSale)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('money in another currency', T, () => {
  it('is never matched, closes as refunded in Paystack, and naira never closes', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const usd = await w.queueUnknown('100.00', { currency: 'USD' })
      await expect(w.preview(w.tunde.user, usd.id, w.adaezeSale)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'currency_not_ngn' },
      })
      const closed = await w.paystack(w.tunde.user).closeUnmatched({
        id: usd.id,
        note: 'Refunded in Paystack on 2 Jan',
      })
      expect(closed).toMatchObject({
        status: 'dismissed',
        closed: { by: 'Tunde Ola', note: 'Refunded in Paystack on 2 Jan' },
      })
      const naira = await w.queueUnknown('1000.00')
      await expect(
        w.paystack(w.tunde.user).closeUnmatched({ id: naira.id, note: 'Not ours at all' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'close_naira' } })
      await expect(
        w.paystack(w.tunde.user).leaveUnmatched({ id: usd.id, note: 'Too late now' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'unmatched_not_open' } })
      expect(await entriesOf({ ...w, tx }, 'receipt:recorded')).toEqual([])
    }))
})

describe('Leave for later', T, () => {
  it('keeps the row open with the note, and on the close checklist', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('2479167.00')
      const row = await w.paystack(w.tunde.user).leaveUnmatched({
        id: q.id,
        note: 'Asked the bank for the sender’s account',
      })
      expect(row).toMatchObject({
        status: 'open',
        left: { by: 'Tunde Ola', note: 'Asked the bank for the sender’s account' },
      })
      const { unmatched } = await w.checks()
      expect(unmatched).toMatchObject({
        state: 'open',
        count: 1,
        amount: '2479167.00',
        link: { kind: 'unmatched', entityId: w.victoria.id },
      })
      expect(unmatched.rows[0]?.label).toContain('Unknown account')
      const [audit] = await auditsOf(tx, w.org.id, 'finance.unmatched.left')
      expect(audit).toMatchObject({ actorUserId: w.tunde.user.id })
    }))

  it('refuses a note too short', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000.00')
      await expect(
        w.paystack(w.tunde.user).leaveUnmatched({ id: q.id, note: 'ok' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('another organization', T, () => {
  it('can neither see, match, leave nor close this organization’s row', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const b = await resolveWorld(tx)
      const q = await w.queueUnknown('1000000.00')
      const theirs = b.paystack(b.tunde.user)
      await expect(theirs.unmatchedItem({ id: q.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        theirs.matchPreview({ id: q.id, subscriptionId: b.adaezeSale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        theirs.resolveUnmatched({
          id: q.id,
          subscriptionId: b.adaezeSale,
          expectedAllocation: 'x',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(theirs.leaveUnmatched({ id: q.id, note: 'Not ours' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      // Nor match ours to their sale, from our side.
      await expect(w.preview(w.tunde.user, q.id, b.adaezeSale)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await w.row(q.id)).status).toBe('open')
    }))
})
