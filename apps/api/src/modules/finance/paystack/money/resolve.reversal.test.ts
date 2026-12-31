import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { withRollback } from '@/test/db'
import { auditsOf } from '../paystack.test-world'
import { type ResolveWorld, resolveWorld } from './resolve.test-world'

// Reversing a receipt that came through Paystack (Finance slice 13 plan §2 rule 10, decision 0093;
// owner, 31 Dec 2026). Paystack still holds the money, so the reversal never credits Paystack
// clearing: a matched receipt's reversal mirrors it (Dr 2200 / Cr 2290) and its row opens again; a
// receipt Paystack made reverses Dr 2200 / Cr 2290 (`reversed_to_suspense`) and its money is
// queued again as a new row. Either way the clearing check stays done and the money can be
// matched again, to another sale. The reversal stays the approved maker-checker flow.

const T = { timeout: 120_000 }

const entriesOf = async (w: ResolveWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id, w.victoria.id)).filter((e) => e.key === key)

const openRows = async (w: ResolveWorld) =>
  (
    await w.tx.execute<{ id: string; reason: string; amount: string }>(sql`select id,
        reason::text as reason, amount::text as amount from unmatched_money
      where organization_id = ${w.org.id} and status = 'open' order by created_at, id`)
  ).rows

describe('reversing a matched receipt', T, () => {
  it('mirrors it into suspense, opens the row again, and the money matches another sale', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const gateway = await w.gatewayCode()
      const q = await w.queueUnknown('2479167.00')
      const first = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const clearing = await w.balance(gateway)
      // Tunde matched it (its recorder), so Aisha asks and the Owner approves.
      await w.reverse(first.receipt.id, { asker: w.aisha.user, approver: w.org.owner })
      const [rev] = await entriesOf(w, 'receipt:reversed')
      const [rec] = await entriesOf(w, 'receipt:recorded')
      expect(rev?.lines).toEqual(['Cr 2290 2479167.00', 'Dr 2200 2479167.00'])
      expect(rev?.reverses).toBe(rec?.id)
      expect(await w.row(q.id)).toMatchObject({
        status: 'open',
        resolved_receipt_id: null,
        resolved_by_user_id: null,
      })
      expect(await w.balance('2290')).toBe('-2479167.00')
      expect(await w.balance(gateway)).toBe(clearing)
      // As the reversal's own audit: written by the person who asked, approved by the Owner.
      const [audit] = await auditsOf(tx, w.org.id, 'finance.unmatched.reopened')
      expect(audit).toMatchObject({ actorUserId: w.aisha.user.id })
      let c = await w.checks()
      expect(c.unmatched).toMatchObject({ state: 'open', count: 1 })
      expect(c.clearing).toMatchObject({ state: 'done' })

      const second = await w.match(w.aisha.user, q.id, w.chidiSale)
      expect(second.receipt.id).not.toBe(first.receipt.id)
      expect(await w.row(q.id)).toMatchObject({
        status: 'resolved',
        resolved_receipt_id: second.receipt.id,
      })
      expect(await w.balance('2290')).toBe('0.00')
      c = await w.checks()
      expect(c.unmatched.state).toBe('done')
      expect(c.suspense.state).toBe('done')
      expect(c.clearing.state).toBe('done')
    }))

  it('excludes the person who matched it from approving the reversal', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('1000000.00')
      const out = await w.match(w.tunde.user, q.id, w.adaezeSale)
      const asked = await w.client(w.aisha.user).client.finance.receipts.reverse({
        id: out.receipt.id,
        reason: 'wrong_subscription',
        note: 'Paid for the wrong buyer',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await expect(
        w.client(w.tunde.user).client.approvals.decide({
          requestId: asked.requestId,
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
      expect((await w.row(q.id)).status).toBe('resolved')
    }))
})

describe('reversing a receipt Paystack made', T, () => {
  it('posts Dr 2200 / Cr 2290, leaves Paystack clearing alone, and queues the money again', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const gateway = await w.gatewayCode()
      const paid = await w.receipted('2000000.00')
      const [receiptId] = paid.receiptIds
      if (!receiptId) throw new Error('no receipt')
      const clearing = await w.balance(gateway)
      expect((await w.checks()).clearing.state).toBe('done')

      await w.reverse(receiptId)
      const [rev, ...more] = await entriesOf(w, 'receipt:reversed_to_suspense')
      expect(more).toEqual([])
      expect(rev?.lines).toEqual(['Cr 2290 2000000.00', 'Dr 2200 2000000.00'])
      expect(rev?.reverses).toBeNull()
      expect(rev?.rows.find((r) => r.code === '2290')?.collection_account_id).toBe(
        w.live.gateway_account_id,
      )
      expect(await entriesOf(w, 'receipt:reversed')).toEqual([])
      expect(await w.balance(gateway)).toBe(clearing)
      const [row, ...others] = await openRows(w)
      expect(others).toEqual([])
      expect(row).toMatchObject({ reason: 'receipt_reversed', amount: '2000000.00' })
      if (!row) throw new Error('no row')
      expect(await w.row(row.id)).toMatchObject({
        reversed_receipt_id: receiptId,
        transaction_outcome: 'receipted',
      })
      // Its own posting is nothing: the reversal already moved the money into suspense.
      expect(await entriesOf(w, 'unmatched_money:received')).toEqual([])
      let c = await w.checks()
      expect(c.clearing.state).toBe('done')
      expect(c.unmatched).toMatchObject({ state: 'open', count: 1, amount: '2000000.00' })
      expect(c.suspense.state).toBe('open')
      const item = await w.paystack(w.tunde.user).unmatchedItem({ id: row.id })
      expect(item).toMatchObject({ reason: 'receipt_reversed', posted: { entryId: rev?.id } })
      expect(item.reasonWords).toMatch(/^RCT-\d+ was reversed$/)

      const p = await w.preview(w.tunde.user, row.id, w.chidiSale)
      expect(p.postsFrom).toBe('suspense')
      const again = await w.match(w.tunde.user, row.id, w.chidiSale)
      const recorded = (await entriesOf(w, 'receipt:recorded')).at(-1)
      expect(recorded?.lines).toEqual(['Dr 2290 2000000.00', 'Cr 2200 2000000.00'])
      expect(await w.balance('2290')).toBe('0.00')
      expect(await w.balance(gateway)).toBe(clearing)
      c = await w.checks()
      expect(c.clearing.state).toBe('done')
      expect(c.unmatched.state).toBe('done')
      expect(c.suspense.state).toBe('done')

      // Reversing the matched receipt opens that same row again (no third row).
      await w.reverse(again.receipt.id, { asker: w.aisha.user, approver: w.org.owner })
      expect((await openRows(w)).map((r) => r.id)).toEqual([row.id])
      expect(await w.balance('2290')).toBe('-2000000.00')
      expect(await w.balance(gateway)).toBe(clearing)
    }))

  it('queues each reversed receipt of one payment on its own row', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      await w.sell('C-01', w.adaeze.id)
      // More than A-02's whole price: the rest reaches Adaeze's second sale (one reference).
      const paid = await w.receipted('90000000.00')
      expect(paid.receiptIds).toHaveLength(2)
      for (const id of paid.receiptIds) await w.reverse(id)
      const rows = await openRows(w)
      expect(rows.map((r) => r.reason)).toEqual(['receipt_reversed', 'receipt_reversed'])
      const amounts = await tx.execute<{ s: string }>(sql`select sum(amount)::text as s
        from unmatched_money where organization_id = ${w.org.id}`)
      expect(amounts.rows[0]?.s).toBe('90000000.00')
      expect((await w.checks()).clearing.state).toBe('done')
    }))

  it('changes nothing for a receipt a person recorded into a bank account', () =>
    withRollback(async (tx) => {
      const w = { ...(await resolveWorld(tx)), tx }
      const r = await w.record(w.tunde.user, w.adaezeSale, '1000000.00')
      await w.reverse(r.receipt.id, { asker: w.aisha.user, approver: w.org.owner })
      expect(await openRows(w)).toEqual([])
      expect(await entriesOf(w, 'receipt:reversed')).toHaveLength(1)
    }))
})
