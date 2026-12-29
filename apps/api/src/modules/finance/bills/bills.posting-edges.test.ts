import { type BillInput, clearedValue } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { createGoodsReceipt, createPurchaseOrder } from '@/test/factories'
import { grniFor, postGrns, rulesWorld, sentAndApproved } from './bills.approve.test-world'
import {
  approve,
  companyBalances,
  posting,
  type RulesWorld,
  rows,
  waiting,
} from './bills.edges.test-world'

// Posting correctness at the edges (slice 8 plan §5 "The source", decisions 0079 and 0080).

const T = { timeout: 120_000 }

/** A bill without a PO: an expense line, a project-cost line with odd kobo and an old invoice. */
/** A bill with free lines, one of them ₦3,500,000.00 from the old books (2110 holds it). */
async function freeBill(w: RulesWorld, invoiceTotal: string): Promise<BillInput> {
  await w.oldBooksOpening('3500000.00')
  return w.poBill(
    {
      purchaseOrderId: null,
      invoiceTotal,
      lines: [
        {
          kind: 'account',
          accountId: await w.accountId('6100'),
          description: 'Billboards',
          amount: '100000.00',
          vat: 'standard',
          whtCategory: 'other_services',
        },
        {
          kind: 'project',
          projectId: w.project.id,
          phaseId: w.project.phaseOf('superstructure').id,
          costRole: 'wip_infrastructure',
          description: 'Access road',
          amount: '1000000.33',
          vat: 'standard',
          whtCategory: 'building_construction',
        },
        {
          kind: 'old_books',
          description: 'INV-0091 from before the books',
          amount: '3500000.00',
          whtCategory: 'supply_goods',
        },
      ],
    },
    {},
  )
}

const claimBack = (tx: DbOrTx, w: RulesWorld, value: 'claim_back' | 'add_to_cost') =>
  tx.execute(sql`update books_settings set vat_on_costs = ${value}::vat_on_costs
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

describe('free lines, VAT and rounding', () => {
  // Lines 4,600,000.33 + VAT 7,500.00 + 75,000.02 = 4,682,500.35.
  it('add to cost: VAT follows its line, old books clears 2110, +40 kobo debits 7900', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx, await freeBill(w, '4682500.75'))
      const p = await posting(tx, w.org.id, id)
      expect(rows(p)).toEqual([
        ['6100', '100000.00', '0.00'],
        ['6100', '7500.00', '0.00'],
        ['1450', '1000000.33', '0.00'],
        ['1450', '75000.02', '0.00'],
        ['2110', '3500000.00', '0.00'],
        ['7900', '0.40', '0.00'],
        ['2100', '0.00', '4682500.75'],
      ])
      expect(p.every((l) => l.contact === w.bua.id)).toBe(true)
      expect((await companyBalances(tx, w.org.id)).every((n) => n === '0.00')).toBe(true)
    }),
  )

  it('claim back: each VAT goes to 1320 and -40 kobo credits 7900', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await claimBack(tx, w, 'claim_back')
      const { id } = await sentAndApproved(w, tx, await freeBill(w, '4682499.95'))
      expect(rows(await posting(tx, w.org.id, id))).toEqual([
        ['6100', '100000.00', '0.00'],
        ['1320', '7500.00', '0.00'],
        ['1450', '1000000.33', '0.00'],
        ['1320', '75000.02', '0.00'],
        ['2110', '3500000.00', '0.00'],
        ['7900', '0.00', '0.40'],
        ['2100', '0.00', '4682499.95'],
      ])
    }),
  )

  it('refuses approval when VAT on costs changed since sending; nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      // The approver read "added to the project's cost"; claiming it back now would differ.
      await claimBack(tx, w, 'claim_back')
      await expect(approve(w, tx, b.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await posting(tx, w.org.id, b.id)).toEqual([])
      const back = await w.client().finance.bills.get({ id: b.id })
      expect(back).toMatchObject({
        status: 'draft',
        cameBack: {
          kind: 'stale',
          note: 'VAT on costs changed since this was sent. Send it again.',
        },
      })
      // Sent again, the request carries the new treatment and posts with it.
      const again = await w
        .client()
        .finance.bills.send({ id: b.id, version: back.version, reason: 'Resent after the change' })
      await approve(w, tx, again.bill.waiting?.requestId ?? '')
      expect((await posting(tx, w.org.id, b.id)).map((l) => l.code)).toContain('1320')
      expect((await w.billRow(b.id)).vatOnCosts).toBe('claim_back')
    }),
  )
})

describe('clearing 2120 across several bills', () => {
  it('two lines of one bill on one PO line at two rates clear it exactly', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const line = (rate: string) => ({
        kind: 'po' as const,
        purchaseOrderLineId: w.poLine.id,
        quantity: '1000',
        rate,
        vat: 'standard' as const,
        whtCategory: 'supply_goods' as const,
      })
      // 9,800,000 + 9,900,000 + VAT 735,000 + 742,500.
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceTotal: '21177500.00', lines: [line('9800'), line('9900')] }),
      )
      expect(await grniFor(tx, w)).toBe('0.00')
      const p = rows(await posting(tx, w.org.id, id))
      expect(p.filter((r) => r[0] === '2120')).toEqual([
        ['2120', '9800000.00', '0.00'],
        ['2120', '9800000.00', '0.00'],
      ])
      expect(p).toContainEqual(['1420', '100000.00', '0.00'])
    }),
  )

  it('parts approved in another order than drafted still clear the delivery exactly', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const po = await createPurchaseOrder(
        tx,
        w.org,
        w.project,
        { id: w.bua.id, vatRegistered: true },
        { status: 'approved', poDate: '2026-12-01', lines: [{ quantity: '10', rate: '0.07' }] },
      )
      const line = po.lines[0]
      if (!line) throw new Error('no line')
      const grn = await createGoodsReceipt(tx, w.org, po, {
        lines: [{ accepted: '10' }],
        receivedOn: '2026-12-04',
        receivedAt: new Date('2026-12-04T10:00:00Z'),
      })
      await postGrns(tx, w, [grn.id])
      const part = (quantity: string, invoiceNumber: string) =>
        waiting(
          w,
          w.poBill(
            { purchaseOrderId: po.id, invoiceNumber, invoiceTotal: '0.25' },
            { purchaseOrderLineId: line.id, quantity, rate: '0.07' },
          ),
        )
      const a = await part('3.333', 'K-1')
      const b = await part('3.333', 'K-2')
      const c = await part('3.334', 'K-3')
      for (const bill of [c, a, b]) await approve(w, tx, bill.requestId)
      const r = await tx.execute<{ total: string }>(sql`
        select sum(cleared_ngn)::text as total from vendor_bill_receipt_lines
        where organization_id = ${w.org.id} and goods_receipt_id = ${grn.id}`)
      expect(r.rows[0]?.total).toBe('0.70')
    }),
  )

  it('rounding up every part never clears more than the delivery put on', () => {
    const delivery = { quantityAccepted: '2.000', rate: '0.01', value: '0.02' }
    let cleared = 0
    for (const already of ['0.000', '0.500', '1.000', '1.500']) {
      const part = clearedValue({ quantity: '0.500' }, delivery, {
        quantity: already,
        cleared: (cleared / 100).toFixed(2),
      })
      cleared += Math.round(Number(part) * 100)
    }
    expect(cleared).toBe(2)
  })
})

describe('an approval while catch-up is stopped (departure 7)', () => {
  it('posts the bill; 2120 nets to nil once catch-up posts the deliveries', T, () =>
    withRollback(async (tx) => {
      const { billsWorld } = await import('./bills.test-world')
      const { seedDefaultRules } = await import('@/modules/approval-rules/approval-rules.service')
      // The deliveries are not on 2120 yet: catch-up stopped before reaching them.
      const w = await billsWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings set catch_up_stopped_at = now(),
        catch_up_stop = '{"message":"Stopped for the test"}'::jsonb, catch_up_finished_at = null where organization_id = ${w.org.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const { id } = await sentAndApproved(w, tx)
      expect(await grniFor(tx, w)).toBe('-19600000.00')
      const list = async () => {
        const { closeChecklistOf } = await import('@/modules/ledger/close/checklist-read')
        return closeChecklistOf(await w.ctx(w.org.owner), {
          entityId: w.victoria.id,
          through: '2026-12-31',
        })
      }
      const between = await list()
      expect(between.items.find((i) => i.key === 'goods_not_billed')?.state).toBe('done')
      await postGrns(tx, w, [w.grn1.id, w.grn2.id])
      expect(await grniFor(tx, w)).toBe('0.00')
      expect((await w.billRow(id)).status).toBe('approved')
      const after = await list()
      expect(after.items.find((i) => i.key === 'goods_not_billed')?.state).toBe('done')
    }),
  )
})
