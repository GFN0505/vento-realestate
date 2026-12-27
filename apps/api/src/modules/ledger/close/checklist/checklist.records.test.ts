import { addDays, foreignAmount, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, units } from '@/db/schema'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createPriceList, startBooks, type TestOrg } from '@/test/factories'
import { cr, dr, writeEntry } from '../../ledger.test-world'
import { backdate, cover, postWorkedOut, workedOutNow } from '../../openings/openings.test-world'
import { monthEndOf, type PostingWorld, postingWorld, START } from '../../posting.test-world'
import { closeChecklistOf } from '../checklist-read'

// The control checks against real postings (Finance slice 6 plan §5 "Sub-ledger side", review
// item 7): each is done after the builders' own entries, foreign rates, kobo rounding and
// reversals included, and open after a deliberate one-kobo manual line on the control account.

const T = { timeout: 120_000 }
const THROUGH = monthEndOf(TODAY)

async function codeOf(tx: DbOrTx, org: TestOrg, code: string) {
  const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${org.id} and code = ${code}`)
  const id = rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

async function itemOf(tx: DbOrTx, org: TestOrg, entityId: string, key: string, through = THROUGH) {
  const list = await closeChecklistOf(await contextFor(tx, org.owner, org), { entityId, through })
  return list.items.find((i) => i.key === key)
}

/** One kobo credited to `code` for the sale, against prepaid expenses, dated `on`. */
async function oneKobo(
  w: PostingWorld,
  entityId: string,
  code: string,
  sub: string,
  on: string = TODAY,
) {
  const s = await w.saleOf(sub)
  await writeEntry(w.tx, w.org, {
    entityId,
    entryDate: on,
    lines: [
      dr(await codeOf(w.tx, w.org, '1240'), '0.01'),
      cr(await codeOf(w.tx, w.org, code), '0.01', {
        subscriptionId: sub,
        contactId: s.contactId,
        projectId: s.projectId,
      }),
    ],
  })
}

/** A pound sale in Parkview with a naira legal fee (2200 and 2210 both), on a GBP account. */
async function poundFeeSale(w: PostingWorld, rate: string) {
  await startBooks(w.tx, w.org, w.parkview.id, { startOn: START })
  const [u] = await w.tx
    .select({ id: units.id, typeId: units.unitTypeId })
    .from(units)
    .where(and(eq(units.organizationId, w.org.id), eq(units.projectId, w.pv.id)))
    .limit(1)
  if (!u) throw new Error('no unit')
  const [acct] = await w.tx
    .insert(collectionAccounts)
    .values({
      organizationId: w.org.id,
      entityId: w.parkview.id,
      bankName: 'Access Bank GBP',
      accountName: 'Collections',
      accountNumber: 'GB29NWBK60161331926800',
      currency: 'GBP',
      createdByUserId: w.org.owner.id,
    })
    .returning({ id: collectionAccounts.id })
  if (!acct) throw new Error('no account')
  const fee = '4250000.00'
  const list = await createPriceList(w.tx, w.org, w.pv, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: u.typeId, price: '85000000.00' }],
    charges: [{ name: 'Legal fee', basis: 'fixed', amount: fee, due: 'with_deposit' }],
  })
  const out = await w.client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: u.id,
      contactId: w.chidi.id,
      priceListId: list.id,
      listPrice: '85000000.00',
      plan: w.plan24,
      emailLetter: false,
      currency: 'GBP',
      fx: { rate, source: 'cbn_official', date: TODAY },
      charges: [{ label: 'Legal fee', amount: foreignAmount(fee, rate), due: 'with_deposit' }],
    }),
  )
  if (out.status !== 'created') throw new Error('expected created')
  return { sub: out.subscription.id, account: acct.id }
}

/**
 * The books opened on `startOn` as approval opens them: the worked-out opening entry, then the
 * covered links (postWorkedOut starts the books).
 */
async function openedOn(tx: DbOrTx, org: TestOrg, entityId: string, startOn: string) {
  const c = { organizationId: org.id, entityId, startOn }
  const worked = await workedOutNow(tx, c)
  expect(worked.lines.length).toBeGreaterThan(0)
  await postWorkedOut(tx, { ...c, userId: org.owner.id }, worked.lines)
  await cover(tx, c)
}

async function reverseReceipt(w: PostingWorld, receiptId: string) {
  const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_amount',
    note: 'Counted twice',
  })
  if (asked.status !== 'pending') throw new Error('expected pending')
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: asked.requestId,
    decision: 'approve',
  })
}

describe('foreign money on the control accounts', T, () => {
  it('agrees for pound receipts at their own rates, kobo rounding on 7900 included', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      // Parts that round a kobo above the bank line: the builders put the kobo on 7900.
      const { sub, account } = await poundFeeSale(w, '1957.123003')
      await w.record(w.tunde.user, sub, '16000.04', { ...w.gbp('1957.123003'), account })
      await w.record(w.tunde.user, sub, '2500.37', {
        ...w.gbp('1949.654321'),
        account,
        reference: 'GBP-2',
      })
      expect(await itemOf(tx, w.org, w.parkview.id, 'buyer_money')).toMatchObject({
        state: 'done',
        count: 0,
      })
      await oneKobo(w, w.parkview.id, '2210', sub)
      expect(await itemOf(tx, w.org, w.parkview.id, 'buyer_money')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '0.01',
        rows: [{ amount: '0.01' }],
      })
    }))

  it('agrees for a part-paid pound refund that leaves a kobo residue, paid after the start', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      // £10,000.37 at 1960.123457: the due less £2,500.00 converted apart is a kobo off the
      // remainder converted at once, so the records carry a residue line (worked-out.ts).
      const sub = await w.paidSale('C-01', { fx: '1960.123457', amount: '10000.37' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const paid = await w.pay(w.aisha.user, refundId, '2500.00', {
        account: w.vgGbp,
        fx: { rate: '1950', source: 'bank', date: TODAY },
      })
      expect(paid.refund).toMatchObject({ status: 'part_paid' })
      expect(TODAY > START).toBe(true)
      expect(await itemOf(tx, w.org, w.victoria.id, 'refunds_payable')).toMatchObject({
        state: 'done',
        count: 0,
      })
      await oneKobo(w, w.victoria.id, '2220', sub)
      expect(await itemOf(tx, w.org, w.victoria.id, 'refunds_payable')).toMatchObject({
        state: 'open',
        amount: '0.01',
      })
    }))
})

describe('receipts reversed after the start', T, () => {
  it('agrees after a mirrored reversal of a receipt posted since the start', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.paidSale('A-02')
      const wrong = await w.record(w.tunde.user, sub, '1000000.00', { reference: 'W-1' })
      await reverseReceipt(w, wrong.receipt.id)
      expect(await itemOf(tx, w.org, w.victoria.id, 'buyer_money')).toMatchObject({
        state: 'done',
      })
      await oneKobo(w, w.victoria.id, '2200', sub)
      expect(await itemOf(tx, w.org, w.victoria.id, 'buyer_money')).toMatchObject({
        state: 'open',
        amount: '0.01',
      })
    }))

  it('agrees after a receipt the opening balances covered is reversed fresh (reversed_covered)', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const before = await w.record(w.tunde.user, sub, '1000000.00')
      // Received five days ago (past the guards), so the opening balances two days ago hold it.
      await backdate(tx, 'receipts', { column: 'id', id: before.receipt.id }, addDays(TODAY, -5))
      const startOn = addDays(TODAY, -2)
      await openedOn(tx, w.org, w.victoria.id, startOn)
      await reverseReceipt(w, before.receipt.id)
      const { rows } = await tx.execute<{ event: string }>(sql`select event::text from posting_links
        where organization_id = ${w.org.id} and source_id = ${before.receipt.id}
        order by event`)
      expect(rows.map((r) => r.event).sort()).toEqual(['recorded', 'reversed_covered'])
      expect(await itemOf(tx, w.org, w.victoria.id, 'buyer_money')).toMatchObject({
        state: 'done',
      })
      await oneKobo(w, w.victoria.id, '2200', sub)
      expect(await itemOf(tx, w.org, w.victoria.id, 'buyer_money')).toMatchObject({
        state: 'open',
        amount: '0.01',
      })
    }))
})

describe('a delivery the opening balances covered, reversed after the start', T, () => {
  it('agrees on 2120 and 1420, and a kobo on 2120 opens it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const { createPurchaseOrder } = await import('@/test/factories')
      const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const got = await receive(w, po, {
        lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }],
      })
      const day = lagosTodayIso(afterApproval(po))
      // Received on the start, so the opening balances hold it on 2120.
      await openedOn(tx, w.org, w.victoria.id, day)
      const later = afterApproval(po, 2)
      await reverseGoods(
        await w.ctxOf(w.kunle.user),
        { id: got.receipt.id, reason: 'Wrong PO' },
        later,
      )
      const through = monthEndOf(lagosTodayIso(later))
      const { rows } = await tx.execute<{ event: string }>(sql`select event::text from posting_links
        where organization_id = ${w.org.id} and source_id = ${got.receipt.id}
        order by event`)
      expect(rows.map((r) => r.event).sort()).toEqual(['received', 'reversed_covered'])
      for (const key of ['goods_not_billed', 'construction_cost']) {
        expect(await itemOf(tx, w.org, w.victoria.id, key, through), key).toMatchObject({
          state: 'done',
        })
      }
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: lagosTodayIso(later),
        lines: [
          dr(await codeOf(tx, w.org, '1240'), '0.01'),
          cr(await codeOf(tx, w.org, '2120'), '0.01', {
            contactId: w.bua.id,
            projectId: w.vg.id,
          }),
        ],
      })
      expect(await itemOf(tx, w.org, w.victoria.id, 'goods_not_billed', through)).toMatchObject({
        state: 'open',
        amount: '0.01',
      })
    }))
})
