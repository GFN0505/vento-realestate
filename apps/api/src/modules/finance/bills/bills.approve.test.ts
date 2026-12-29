import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createGoodsReceipt, createPurchaseOrder } from '@/test/factories'
import {
  approveAs,
  entryLines,
  grniFor,
  noMail,
  postGrns,
  REASON,
  rulesWorld,
  sentAndApproved,
} from './bills.approve.test-world'

// Send and approve (Finance slice 8 plan §5, §11 tests "golden", "claim back", "price
// difference", "partial", "kobo", "rounding"): the bill waits on a request, the last approval
// posts one balanced entry dated the bill date, 2120 is cleared by exactly what each delivery
// put there, and the 0108 guards hold at commit (settle runs them now).

const T = { timeout: 120_000 }

describe('bills.send and approval', () => {
  it('golden: 2,000 bags of cement post Dr 2120, Dr 1320 or cost, Cr 2100', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const file = await w.invoiceFile()
      const made = await w.client().finance.bills.create({ ...w.poBill(), invoiceFileId: file.id })
      const sent = await w
        .client()
        .finance.bills.send({ id: made.id, version: made.version, reason: REASON })
      expect(sent.bill).toMatchObject({
        status: 'waiting',
        version: made.version + 1,
        waitingFor: expect.stringContaining('Finance'),
      })
      const requestId = sent.bill.waiting?.requestId ?? ''
      const done = await approveAs(await w.ctx(w.org.owner), requestId)
      expect(done.ran).toBe(true)
      // After commit, the bill's own words replace the engine's "… approved".
      expect(
        await done.afterCommit?.({ db: tx, mailer: noMail, organizationId: w.org.id }),
      ).toEqual({
        notice: expect.stringMatching(/^BILL-0001 approved · JE-\d{4} posted$/),
      })
      await settle(tx)
      const bill = await w.client().finance.bills.get({ id: made.id })
      expect(bill).toMatchObject({ status: 'approved', entry: { number: expect.any(String) } })
      const lines = await entryLines(tx, w.org.id, made.id)
      // VAT on costs defaults to added to cost: the VAT lands on the project with the goods.
      expect(lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2120', '19600000.00', '0.00'],
        ['1420', '1470000.00', '0.00'],
        ['2100', '0.00', '21070000.00'],
      ])
      expect(lines[0]?.entry_date).toBe('2026-12-10')
      expect(lines[0]?.description).toBe('Bill BILL-0001 · BUA Distributors Ltd · BUA-INV-55821')
      expect(lines.every((l) => l.contact === w.bua.id)).toBe(true)
      expect(await grniFor(tx, w)).toBe('0.00')
      const row = await w.billRow(made.id)
      expect(row).toMatchObject({
        approvedByUserId: w.org.owner.id,
        vatOnCosts: 'add_to_cost',
      })
      const audit = await tx.execute<{ action: string }>(sql`
        select action from audit_events where organization_id = ${w.org.id}
          and target_id = ${made.id} order by created_at, action`)
      expect(audit.rows.map((r) => r.action)).toEqual(
        expect.arrayContaining(['finance.bill.requested', 'finance.bill.approved']),
      )
      // History reads "Approved by" the approver; the maker stays in the details.
      const approved = await tx.execute<{ id: string; name: string; maker: unknown }>(sql`
        select actor_user_id as id, actor_name as name, metadata->'maker' as maker
        from audit_events where organization_id = ${w.org.id} and target_id = ${made.id}
          and action = 'finance.bill.approved'`)
      expect(approved.rows).toEqual([
        {
          id: w.org.owner.id,
          name: w.org.owner.name,
          maker: { userId: w.tunde.user.id, name: w.tunde.user.name },
        },
      ])
    }),
  )

  it('claim back: VAT goes to 1320 input VAT', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await tx.execute(sql`update books_settings set vat_on_costs = 'claim_back'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const { id } = await sentAndApproved(w, tx)
      const lines = await entryLines(tx, w.org.id, id)
      expect(lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2120', '19600000.00', '0.00'],
        ['1320', '1470000.00', '0.00'],
        ['2100', '0.00', '21070000.00'],
      ])
    }),
  )

  it('price difference: the extra over the PO rate goes to the project cost', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceTotal: '21285000.00' }, { rate: '9900' }),
      )
      const lines = await entryLines(tx, w.org.id, id)
      expect(lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2120', '19600000.00', '0.00'],
        ['1420', '200000.00', '0.00'],
        ['1420', '1485000.00', '0.00'],
        ['2100', '0.00', '21285000.00'],
      ])
      expect(await grniFor(tx, w)).toBe('0.00')
    }),
  )

  it('a lower rate credits the difference back off the project cost', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceTotal: '20855000.00' }, { rate: '9700' }),
      )
      const lines = await entryLines(tx, w.org.id, id)
      expect(lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2120', '19600000.00', '0.00'],
        ['1420', '0.00', '200000.00'],
        ['1420', '1455000.00', '0.00'],
        ['2100', '0.00', '20855000.00'],
      ])
    }),
  )

  it('partial: two bills for 1,000 bags each clear 2120 to nil between them', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const half = w.poBill({ invoiceTotal: '10535000.00' }, { quantity: '1000' })
      const first = await sentAndApproved(w, tx, half)
      expect(await grniFor(tx, w)).toBe('9800000.00')
      const second = await sentAndApproved(w, tx, {
        ...half,
        invoiceNumber: 'BUA-INV-55822',
      })
      expect(await grniFor(tx, w)).toBe('0.00')
      // The first takes GRN-0001's 1,000 of 1,200; the second 200 from GRN-0001, 800 from GRN-0002.
      expect(await w.takes(first.id)).toEqual([
        { reference: w.grn1.reference, quantity: '1000.000' },
      ])
      expect(await w.takes(second.id)).toEqual([
        { reference: w.grn1.reference, quantity: '200.000' },
        { reference: w.grn2.reference, quantity: '800.000' },
      ])
      const po = await w.client(w.org.owner).projects.po.get({ id: w.po.id })
      expect(po.billed).toEqual({
        amount: '19600000.00',
        lines: [{ purchaseOrderLineId: w.poLine.id, quantity: '2000.000' }],
      })
    }),
  )

  it('kobo: three parts of one delivery clear exactly what it put on 2120', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      // 10 kg at ₦0.07: the delivery put ₦0.70 on 2120. Thirds of 3.333 kg are ₦0.23 each by
      // rate, so the last part takes the remainder, ₦0.24, and the kobo goes to the project.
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
      const parts = ['3.333', '3.333', '3.334']
      for (const [i, qty] of parts.entries()) {
        await sentAndApproved(
          w,
          tx,
          w.poBill(
            { purchaseOrderId: po.id, invoiceNumber: `K-${i + 1}`, invoiceTotal: '0.25' },
            { purchaseOrderLineId: line.id, quantity: qty, rate: '0.07' },
          ),
        )
      }
      // The cement (GRN-0001 and GRN-0002) is still on 2120; the ₦0.70 is cleared to the kobo.
      expect(await grniFor(tx, w)).toBe('19600000.00')
      const cleared = await tx.execute<{ v: string }>(sql`
        select string_agg(t.cleared_ngn::text, ',' order by b.number) as v
        from vendor_bill_receipt_lines t
        join vendor_bills b on b.organization_id = t.organization_id and b.id = t.bill_id
        where t.organization_id = ${w.org.id} and t.goods_receipt_id = ${grn.id}`)
      expect(cleared.rows[0]?.v).toBe('0.23,0.23,0.24')
    }),
  )
})
