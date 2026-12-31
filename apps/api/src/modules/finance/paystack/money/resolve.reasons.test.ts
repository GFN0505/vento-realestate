import {
  addDays,
  Decimal,
  REVERSAL_REASONS,
  type ReversalReason,
  requeuesOnReversal,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { post } from '@/modules/ledger/seam'
import { getEntry } from '@/modules/ledger/views/entry'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { paidAtOn } from './money.test-world'
import { type ResolveWorld, resolveWorld } from './resolve.test-world'

// Which reversals put Paystack money back in the queue (owner, 31 Dec 2026): the wrong sale, the
// wrong amount and other do (Dr 2200 / Cr 2290, a row to match again); recalled by the bank and
// recorded twice reverse out of Paystack clearing as before, since the money left (or was never
// there twice); AML review stays out of the queue too, so nobody quietly matches again what a
// checker reversed. Then the opening-balance and dating edges of reversing and matching again
// (plan §2 rules 9–10): a covered row, a Paystack receipt inside the opening balances, a catch-up
// that posts the re-match before its reversal, and suspense day by day.

const T = { timeout: 120_000 }

const keysOf = async (w: ResolveWorld, prefix: string) =>
  (await ledgerOf(w.tx, w.org.id, w.victoria.id)).filter((e) => e.key.startsWith(prefix))

const openRows = async (w: ResolveWorld) =>
  (
    await w.tx.execute<{ id: string; amount: string }>(sql`select id, amount::text as amount
      from unmatched_money where organization_id = ${w.org.id} and status = 'open'
      order by created_at, id`)
  ).rows

/** Both sales began a month ago, so money paid days ago is theirs (test-only, triggers off). */
async function salesBegunEarlier(w: ResolveWorld) {
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(sql`update subscriptions set subscribed_on = ${addDays(TODAY, -30)}
    where organization_id = ${w.org.id}`)
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

/** 2290's balance as at the end of `day` (debit less credit). */
async function suspenseOn(w: ResolveWorld, day: string) {
  const r = await w.tx.execute<{ b: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::numeric(14, 2)::text as b
    from journal_lines l
    join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id} and a.code = '2290'
      and e.entry_date <= ${day}`)
  return r.rows[0]?.b ?? '0.00'
}

describe('a receipt Paystack made, reversed', T, () => {
  it.each(REVERSAL_REASONS)('for %s', (reason) =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const gateway = await w.gatewayCode()
      const paid = await w.receipted('1500000.00')
      const [id] = paid.receiptIds
      if (!id) throw new Error('no receipt')
      const clearing = await w.balance(gateway)
      await w.reverse(id, { reason })
      if (requeuesOnReversal(reason)) {
        const [rev] = await keysOf(w, 'receipt:reversed_to_suspense')
        expect(rev?.lines).toEqual(['Cr 2290 1500000.00', 'Dr 2200 1500000.00'])
        expect(await w.balance(gateway)).toBe(clearing)
        expect(await openRows(w)).toEqual([expect.objectContaining({ amount: '1500000.00' })])
        expect((await w.checks()).clearing.state).toBe('done')
      } else {
        const [rev, ...more] = await keysOf(w, 'receipt:reversed')
        expect(more).toEqual([])
        expect(rev?.key).toBe('receipt:reversed')
        expect(rev?.lines).toEqual([`Cr ${gateway} 1500000.00`, 'Dr 2200 1500000.00'])
        // Out of Paystack clearing (what is left there is Paystack's fee, posted on its own).
        expect(await w.balance(gateway)).toBe(new Decimal(clearing).minus('1500000.00').toFixed(2))
        expect(await openRows(w)).toEqual([])
        expect(await w.balance('2290')).toBe('0.00')
      }
    }),
  )
})

describe('a receipt matched from the queue, reversed', T, () => {
  const reasons: ReversalReason[] = ['recalled_by_bank', 'recorded_twice', 'aml_review']
  it.each(reasons)('for %s: out of Paystack clearing, the row stays matched', (reason) =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const gateway = await w.gatewayCode()
      const q = await w.queueUnknown('800000.00')
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const clearing = await w.balance(gateway)
      await w.reverse(out.receipt.id, { asker: w.aisha.user, approver: w.org.owner, reason })
      const [rev, ...more] = await keysOf(w, 'receipt:reversed')
      expect(more).toEqual([])
      expect(rev?.key).toBe('receipt:reversed_to_gateway')
      expect(rev?.reverses).toBeNull()
      expect(rev?.lines).toEqual([`Cr ${gateway} 800000.00`, 'Dr 2200 800000.00'])
      expect(await w.row(q.id)).toMatchObject({
        status: 'resolved',
        resolved_receipt_id: out.receipt.id,
      })
      expect(await w.balance('2290')).toBe('0.00')
      expect(await w.balance(gateway)).toBe(new Decimal(clearing).minus('800000.00').toFixed(2))
      expect((await w.checks()).unmatched.state).toBe('done')
      // The entry explains itself and names the receipt and its recorded entry.
      const entry = await getEntry({ ...w.ctx.tunde, db: tx }, rev?.id ?? '')
      expect(entry.paystackReversal).toMatchObject({
        kind: 'to_gateway',
        receipt: { id: out.receipt.id, number: out.receipt.number },
        recorded: { number: expect.stringMatching(/^JE-/) },
      })
    }),
  )

  it('for the wrong sale: explained as back in the queue on its entry', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const paid = await w.receipted('1500000.00')
      await w.reverse(paid.receiptIds[0] ?? '')
      const [rev] = await keysOf(w, 'receipt:reversed_to_suspense')
      const entry = await getEntry({ ...w.ctx.tunde, db: tx }, rev?.id ?? '')
      expect(entry.paystackReversal).toMatchObject({ kind: 'to_suspense' })
      expect(entry.paystackReversal?.receipt.id).toBe(paid.receiptIds[0])
    }))
})

describe('opening balances', T, () => {
  it('a matched receipt from a covered row reverses back to 3200, and matches again from it', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('500000.00', { paidAt: paidAtOn(w.startOn) })
      const first = await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect((await keysOf(w, 'receipt:recorded'))[0]?.lines[0]).toBe('Dr 3200 500000.00')
      await w.reverse(first.receipt.id, { asker: w.aisha.user, approver: w.org.owner })
      const [rev] = await keysOf(w, 'receipt:reversed')
      expect(rev?.lines).toEqual(['Cr 3200 500000.00', 'Dr 2200 500000.00'])
      expect(await w.row(q.id)).toMatchObject({ status: 'open' })
      const p = await w.preview(w.tunde.user, q.id, w.chidiSale)
      expect(p).toMatchObject({ postsFrom: 'opening_equity', receivedOn: TODAY })
      await w.match(w.tunde.user, q.id, w.chidiSale)
      const again = (await keysOf(w, 'receipt:recorded')).at(-1)
      expect(again?.lines[0]).toBe('Dr 3200 500000.00')
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('a Paystack receipt inside the opening balances reverses into suspense, matched from it', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx, { started: false })), tx }
      await salesBegunEarlier(w)
      const paid = await w.receipted('600000.00', { paidAt: paidAtOn(addDays(TODAY, -3)) })
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(TODAY, -2) })
      // Covered: inside the opening balances, nothing of its own posted.
      expect(await keysOf(w, 'receipt:recorded')).toEqual([])
      await w.reverse(paid.receiptIds[0] ?? '')
      const [rev] = await keysOf(w, 'receipt:reversed_to_suspense')
      expect(rev?.lines).toEqual(['Cr 2290 600000.00', 'Dr 2200 600000.00'])
      expect(rev?.entryDate).toBe(TODAY)
      const [row] = await openRows(w)
      if (!row) throw new Error('not queued')
      expect((await w.preview(w.tunde.user, row.id, w.chidiSale)).postsFrom).toBe('suspense')
      await w.match(w.tunde.user, row.id, w.chidiSale)
      expect((await keysOf(w, 'receipt:recorded')).at(-1)?.lines[0]).toBe('Dr 2290 600000.00')
      expect(await w.balance('2290')).toBe('0.00')
    }))
})

describe('dating a match after a reversal', T, () => {
  it('keeps suspense nil every day across the reversal and the re-match', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const paidOn = addDays(TODAY, -6)
      await salesBegunEarlier(w)
      const paid = await w.receipted('700000.00', { paidAt: paidAtOn(paidOn) })
      await w.reverse(paid.receiptIds[0] ?? '')
      const [row] = await openRows(w)
      if (!row) throw new Error('not queued')
      // Before the reversal day nothing was in suspense, and the close check agrees.
      expect(await suspenseOn(w, addDays(TODAY, -1))).toBe('0.00')
      expect((await w.checks(addDays(TODAY, -1))).unmatched.state).toBe('done')
      expect(await suspenseOn(w, TODAY)).toBe('-700000.00')
      expect((await w.checks(TODAY)).unmatched).toMatchObject({ count: 1, amount: '700000.00' })
      const p = await w.preview(w.tunde.user, row.id, w.chidiSale)
      expect(p).toMatchObject({ paidOn, receivedOn: TODAY })
      await w.match(w.tunde.user, row.id, w.chidiSale)
      for (let d = paidOn; d <= TODAY; d = addDays(d, 1)) {
        expect(await suspenseOn(w, d)).toBe('0.00')
      }
      // The receipt still says when Paystack was paid.
      const r = await tx.execute<{ on: string | null }>(sql`select
          snapshot->>'paidThroughPaystackOn' as on from receipts
        where organization_id = ${w.org.id} and unmatched_money_id = ${row.id}`)
      expect(r.rows[0]?.on).toBe(paidOn)
    }))

  it('the catch-up posting the re-match before its reversal still debits suspense', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx, { started: false })), tx }
      const paid = await w.receipted('400000.00')
      const [id] = paid.receiptIds
      if (!id) throw new Error('no receipt')
      await w.reverse(id)
      const [row] = await openRows(w)
      if (!row) throw new Error('not queued')
      const again = await w.match(w.tunde.user, row.id, w.chidiSale)
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(TODAY, -1) })
      // The re-match first, by hand, before the catch-up reaches the reversal.
      await post(
        tx,
        { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Ola' },
        { source: 'receipt', id: again.receipt.id, event: 'recorded' },
      )
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
      const recorded = await keysOf(w, 'receipt:recorded')
      expect(recorded.map((e) => e.lines[0]?.replace(/-\d+/, ''))).toEqual(
        expect.arrayContaining(['Dr 1180 400000.00', 'Dr 2290 400000.00']),
      )
      expect(await keysOf(w, 'receipt:reversed_to_suspense')).toHaveLength(1)
      expect(await w.balance('2290')).toBe('0.00')
      expect(await keysOf(w, 'unmatched_money:received')).toEqual([])
    }))
})

describe('the same submit again', T, () => {
  it('answers the receipt it made; another person, sale or allocation is refused', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const q = await w.queueUnknown('900000.00')
      const p = await w.preview(w.tunde.user, q.id, w.adaezeSale)
      const input = { id: q.id, subscriptionId: w.adaezeSale, expectedAllocation: p.digest }
      const c = w.client(w.tunde.user)
      const first = await c.client.paystack.resolveUnmatched(input)
      const again = await c.client.paystack.resolveUnmatched(input)
      expect(again.receipt).toEqual(first.receipt)
      // Receipt detail says who matched it and when Paystack was paid.
      const detail = await c.client.finance.receipts.get({ id: first.receipt.id })
      expect(detail.paystack).toMatchObject({ matchedBy: 'Tunde Ola', paidOn: TODAY })
      // Delivered once: the replay sends nothing.
      expect(c.mailer.messages.filter((m) => m.tag === 'receipt')).toHaveLength(1)
      const n = await tx.execute(sql`select 1 from receipts where unmatched_money_id = ${q.id}`)
      expect(n.rows).toHaveLength(1)
      await expect(w.paystack(w.aisha.user).resolveUnmatched(input)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'unmatched_not_open' },
      })
      await expect(
        w.paystack(w.tunde.user).resolveUnmatched({ ...input, subscriptionId: w.chidiSale }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'unmatched_not_open' } })
      await expect(
        w.paystack(w.tunde.user).resolveUnmatched({ ...input, expectedAllocation: 'other' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'unmatched_not_open' } })
    }))
})
