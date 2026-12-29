import { BILL_STATUSES, type BillStatus } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { goodsReceipts, vendorBillLines, vendorBillReceiptLines, vendorBills } from '@/db/schema'
import { type GuardName, isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import {
  createGoodsReceipt,
  createOrganization,
  createProject,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { type BillsWorld, billsWorld } from './bills.test-world'

// 0108's lifecycle, month-lock, books-start, take and at-commit guards, with raw writes
// (bills.guards.test.ts covers the rest). Deferred checks never run in a rolled-back test unless
// made immediate, so a bill can be walked to approved by hand.

const T = { timeout: 120_000 }

async function run(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>, atCommit?: string) {
  let error: unknown = null
  await tx
    .transaction(async (sp) => {
      await write(sp)
      if (atCommit) await sp.execute(sql`set constraints ${sql.raw(atCommit)} immediate`)
      // Nothing is kept: each attempt starts from the same state.
      throw new Error('undo')
    })
    .catch((e: unknown) => {
      if ((e as Error).message !== 'undo') error = e
    })
  if (atCommit) await tx.execute(sql`set constraints ${sql.raw(atCommit)} deferred`)
  return error
}

async function refused(
  tx: DbOrTx,
  name: GuardName,
  write: (sp: DbOrTx) => Promise<unknown>,
  atCommit?: string,
) {
  const e = await run(tx, write, atCommit)
  expect(
    isGuardViolation(e, name),
    `${name}: ${String((e as { cause?: unknown })?.cause ?? e)}`,
  ).toBe(true)
}

async function allowed(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>, atCommit?: string) {
  const e = await run(tx, write, atCommit)
  expect(e, String((e as { cause?: unknown } | null)?.cause ?? e)).toBeNull()
}

/** A draft taking `quantity` bags, with its invoice attached. */
async function draft(w: BillsWorld, quantity = '1000', invoiceTotal = '10535000') {
  const file = await w.invoiceFile()
  return w
    .client()
    .finance.bills.create(w.poBill({ invoiceTotal, invoiceFileId: file.id }, { quantity }))
}

/** A request a waiting bill can name (vendor_bills_waiting_request); PR 2 makes real ones. */
async function requestFor(tx: DbOrTx, org: string, billId: string) {
  const r = await tx.execute<{ id: string }>(sql`
    insert into approval_requests (organization_id, action_key, module, subject_type, subject_id,
      payload, summary, reason, maker_member_id, maker_user_id, maker_name, status, step_count,
      policy, expires_at, decided_at)
    select ${org}, 'finance.bill.approve', 'finance', 'vendor_bill', ${billId},
      '{}'::jsonb, '{}'::jsonb, 'Test bill', m.id, m.user_id, u.name, 'approved', 1,
      'Approve a bill', now() + interval '1 day', now()
    from members m join roles ro on ro.organization_id = m.organization_id and ro.id = m.role_id
    join users u on u.id = m.user_id
    where m.organization_id = ${org} and ro.key = 'owner' limit 1
    returning id`)
  return r.rows[0]?.id ?? ''
}

/** Applies the move; inside a savepoint when handed to `run`. */
const to = async (tx: DbOrTx, w: BillsWorld, id: string, status: BillStatus) =>
  (await move(tx, w, id, status))(tx)

/** The move's write, with what it needs read first. */
const move = async (tx: DbOrTx, w: BillsWorld, id: string, status: BillStatus) => {
  const row = await w.billRow(id)
  const approval =
    status === 'approved'
      ? {
          approvedAt: sql`now()`,
          approvedByUserId: w.org.owner.id,
          vatOnCosts: 'add_to_cost' as const,
        }
      : {}
  const voided =
    status === 'void'
      ? { voidedAt: sql`now()`, voidedByUserId: w.tunde.user.id, voidReason: 'Entered twice' }
      : {}
  const request =
    status === 'waiting' ? { approvalRequestId: await requestFor(tx, w.org.id, id) } : {}
  const set = { status, version: row.version + 1, ...approval, ...voided, ...request }
  return (sp: DbOrTx) => sp.update(vendorBills).set(set).where(eq(vendorBills.id, id))
}

/**
 * 0108's allowed moves, with 0111's approved → paid (a bill paid in one payment) and 0113's way
 * back from part paid and paid (a reversal, decision 0084). The flow allows those; the status
 * check at commit holds them to a reversal (bills-payment-reversal.guards.test.ts).
 */
const MOVES: Record<BillStatus, BillStatus[]> = {
  draft: ['waiting', 'void'],
  waiting: ['draft', 'approved', 'void'],
  approved: ['part_paid', 'paid', 'void'],
  part_paid: ['approved', 'paid'],
  paid: ['approved', 'part_paid'],
  void: [],
}

const PATH: Record<BillStatus, BillStatus[]> = {
  draft: [],
  waiting: ['waiting'],
  approved: ['waiting', 'approved'],
  part_paid: ['waiting', 'approved', 'part_paid'],
  paid: ['waiting', 'approved', 'part_paid', 'paid'],
  void: ['void'],
}

describe('the bill lifecycle at the table', () => {
  it.each(BILL_STATUSES)('from %s, moves only where the lifecycle goes', T, (from) =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      for (const status of PATH[from]) await to(tx, w, bill.id, status)
      for (const next of BILL_STATUSES) {
        if (next === from) continue
        const e = await run(tx, await move(tx, w, bill.id, next))
        expect(e === null, `${from} → ${next}: ${String((e as Error | null)?.cause ?? '')}`).toBe(
          MOVES[from].includes(next),
        )
      }
    }),
  )

  it('freezes an approved bill: money, dates, file, note and approver', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      await to(tx, w, bill.id, 'waiting')
      await to(tx, w, bill.id, 'approved')
      const changes: Partial<typeof vendorBills.$inferInsert>[] = [
        { total: '1.00', subtotal: '1.00', vatAmount: '0', invoiceTotal: '1.00' },
        { dueDate: '2027-02-01' },
        { billDate: '2026-12-11' },
        { invoiceNumber: 'OTHER' },
        { note: 'Changed after approval' },
        { vatOnCosts: 'claim_back' },
        { approvedByUserId: w.tunde.user.id },
        { purchaseOrderId: null },
      ]
      for (const set of changes) {
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp
            .update(vendorBills)
            .set({ ...set, version: 4 })
            .where(eq(vendorBills.id, bill.id)),
        )
      }
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp.delete(vendorBillReceiptLines).where(eq(vendorBillReceiptLines.billId, bill.id)),
      )
    }),
  )

  // One table only: a cascading truncate locks several and can deadlock the files run alongside.
  it('never truncates what lines take', T, () =>
    withRollback(async (tx) => {
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp.execute(sql`truncate vendor_bill_receipt_lines`),
      )
    }),
  )
})

describe('month lock and books start (0063, 0080)', () => {
  it('lets a bill in a locked month go back or be voided, never forward', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await refused(tx, 'ledger_source_open', await move(tx, w, bill.id, 'waiting'))
      await allowed(tx, await move(tx, w, bill.id, 'void'))
    }),
  )

  it('refuses approval once the month is locked, and lets the request be released', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      await to(tx, w, bill.id, 'waiting')
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await refused(tx, 'ledger_source_open', await move(tx, w, bill.id, 'approved'))
      await allowed(tx, await move(tx, w, bill.id, 'draft'))
      await allowed(tx, await move(tx, w, bill.id, 'void'))
    }),
  )

  it('lets an approved bill in a month locked since be voided', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      await to(tx, w, bill.id, 'waiting')
      await to(tx, w, bill.id, 'approved')
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await allowed(tx, await move(tx, w, bill.id, 'void'))
    }),
  )

  it('refuses a bill dated on the start day or in a locked month, written raw', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      const {
        id: _i,
        invoiceKey: _k,
        createdAt: _c,
        updatedAt: _u,
        ...row
      } = await w.billRow(bill.id)
      const copy = (billDate: string) => (sp: DbOrTx) =>
        sp.insert(vendorBills).values({
          ...row,
          number: 'BILL-0900',
          invoiceNumber: 'RAW-1',
          invoiceFileId: null,
          invoiceDate: billDate,
          billDate,
          dueDate: billDate,
        })
      await refused(tx, 'ledger_source_open', copy('2026-11-30'))
      await allowed(tx, copy('2026-12-01'))
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await refused(tx, 'ledger_source_open', copy('2026-12-31'))
      await allowed(tx, copy('2027-01-01'))
    }),
  )
})

describe('a billed delivery', () => {
  const reverse = (w: BillsWorld) => (sp: DbOrTx) =>
    sp
      .update(goodsReceipts)
      .set({ reversedAt: new Date(), reversedByUserId: w.org.owner.id, reversedReason: 'Wrong' })
      .where(eq(goodsReceipts.id, w.grn1.id))

  it.each(['draft', 'waiting', 'approved', 'part_paid', 'paid'] as const)(
    'can’t be reversed while its bill is %s',
    T,
    (status) =>
      withRollback(async (tx) => {
        const w = await billsWorld(tx)
        const bill = await draft(w)
        for (const s of PATH[status]) await to(tx, w, bill.id, s)
        await refused(tx, 'goods_receipts_not_billed', reverse(w))
      }),
  )
})

describe('takes from anywhere else (0079)', () => {
  it('refuses another organization’s, company’s or vendor’s delivery', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      const [take] = await tx
        .select()
        .from(vendorBillReceiptLines)
        .where(eq(vendorBillReceiptLines.billId, bill.id))
      if (!take) throw new Error('no take')

      const deliveryFor = async (
        org: Parameters<typeof createPurchaseOrder>[1],
        project: Parameters<typeof createPurchaseOrder>[2],
        vendorId: string,
      ) => {
        const po = await createPurchaseOrder(
          tx,
          org,
          project,
          { id: vendorId, vatRegistered: true },
          { status: 'approved', poDate: '2026-12-01' },
        )
        const grn = await createGoodsReceipt(tx, org, po, {
          lines: [{ accepted: '500' }],
          receivedOn: '2026-12-03',
        })
        const line = grn.lines[0]
        if (!line) throw new Error('no delivery line')
        return { grn, line, poLineId: line.purchaseOrderLineId }
      }
      const other = await createOrganization(tx)
      const theirs = await deliveryFor(
        other,
        await createProject(tx, other),
        (await createVendor(tx, other)).id,
      )
      const parkview = await deliveryFor(
        w.org,
        await createProject(tx, w.org, { entityId: w.parkview.id, name: 'Parkview Court' }),
        w.bua.id,
      )
      const dangote = await deliveryFor(
        w.org,
        w.project,
        (await createVendor(tx, w.org, { name: 'Dangote Cement Plc' })).id,
      )
      for (const [name, d] of Object.entries({ theirs, parkview, dangote })) {
        // Claiming the bill line's own PO line, and claiming the delivery's: neither gets in.
        for (const poLineId of [take.purchaseOrderLineId, d.poLineId]) {
          const e = await run(tx, (sp) =>
            sp
              .update(vendorBillReceiptLines)
              .set({
                goodsReceiptId: d.grn.id,
                goodsReceiptLineId: d.line.id,
                purchaseOrderLineId: poLineId,
                quantity: '1',
              })
              .where(eq(vendorBillReceiptLines.id, take.id)),
          )
          expect(
            isGuardViolation(e, 'vendor_bill_receipt_lines_check') || isForeignKeyViolation(e),
            `${name}: ${String((e as Error | null)?.cause ?? e)}`,
          ).toBe(true)
        }
      }
      // A line can't point at another organization's or company's PO line either.
      for (const d of [theirs, parkview, dangote]) {
        const e = await run(tx, (sp) =>
          sp
            .update(vendorBillLines)
            .set({ purchaseOrderLineId: d.poLineId })
            .where(eq(vendorBillLines.billId, bill.id)),
        )
        expect(
          isGuardViolation(e, 'vendor_bill_lines_check') || isForeignKeyViolation(e),
          String((e as Error | null)?.cause ?? e),
        ).toBe(true)
      }
    }),
  )

  it('counts every live bill’s takes against what the delivery accepted', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await draft(w, '1000')
      const { entityId: _e, ...rest } = w.poBill()
      expect(rest.vendorId).toBe(w.bua.id)
      const second = await w
        .client()
        .finance.bills.create(
          w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '2107000' }, { quantity: '200' }),
        )
      const [take] = await tx
        .select()
        .from(vendorBillReceiptLines)
        .where(eq(vendorBillReceiptLines.billId, second.id))
      if (!take) throw new Error('no take')
      // GRN-0001 accepted 1,200: 1,000 and 200 are on two bills.
      await refused(tx, 'vendor_bill_receipt_lines_check', (sp) =>
        sp
          .update(vendorBillReceiptLines)
          .set({ quantity: '200.001' })
          .where(eq(vendorBillReceiptLines.id, take.id)),
      )
    }),
  )
})

describe('a bill waiting for approval (review)', () => {
  it('keeps its PO, invoice, dates and file until it comes back to draft', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      await to(tx, w, bill.id, 'waiting')
      const other = await w.invoiceFile()
      const change = (set: Partial<typeof vendorBills.$inferInsert>) => (sp: DbOrTx) =>
        sp
          .update(vendorBills)
          .set({ ...set, version: 3 })
          .where(eq(vendorBills.id, bill.id))
      for (const set of [
        { dueDate: '2027-02-01' },
        { billDate: '2026-12-11' },
        { invoiceDate: '2026-12-09' },
        { invoiceNumber: 'BUA-INV-99999' },
        { invoiceFileId: other.id },
        { purchaseOrderId: null },
      ]) {
        await refused(tx, 'vendor_bills_flow', change(set))
      }
      // Sent back to draft, the same change is the draft's to make.
      await allowed(tx, change({ status: 'draft', approvalRequestId: null, dueDate: '2027-02-01' }))
    }),
  )
})

describe('cleared values (0079) and the deferred totals', () => {
  const COMMIT = 'vendor_bill_receipt_lines_cleared_value'
  const TOTALS = 'vendor_bills_totals, vendor_bill_lines_totals'

  /** A waiting bill for all 2,000 bags: takes GRN-0001 (₦11,760,000) and GRN-0002 (₦7,840,000). */
  async function waiting(tx: DbOrTx) {
    const w = await billsWorld(tx)
    const bill = await draft(w, '2000', '21070000')
    await to(tx, w, bill.id, 'waiting')
    const takes = await tx
      .select()
      .from(vendorBillReceiptLines)
      .where(eq(vendorBillReceiptLines.billId, bill.id))
    const big = takes.find((t) => t.quantity === '1200.000')
    const small = takes.find((t) => t.quantity === '800.000')
    if (!big || !small) throw new Error('two takes expected')
    return { w, bill, big, small }
  }

  const clear = (id: string, value: string) => (sp: DbOrTx) =>
    sp
      .update(vendorBillReceiptLines)
      .set({ clearedNgn: value })
      .where(eq(vendorBillReceiptLines.id, id))

  it.each([
    ['11759999.99', false],
    ['11760000.01', false],
    ['11760000.00', true],
  ])('a fully taken delivery clearing %s commits: %s', T, (value, ok) =>
    withRollback(async (tx) => {
      const { w, bill, big } = await waiting(tx)
      const approve = await move(tx, w, bill.id, 'approved')
      // The approving transaction approves first (approved_at = now()), then clears.
      const write = async (sp: DbOrTx) => {
        await approve(sp)
        await clear(big.id, value)(sp)
      }
      if (ok) await allowed(tx, write, COMMIT)
      else await refused(tx, 'vendor_bill_receipt_lines_check', write, COMMIT)
    }),
  )

  it('sets a cleared value once, alone, and not after the approving transaction', T, () =>
    withRollback(async (tx) => {
      const { w, bill, big } = await waiting(tx)
      // Waiting, nothing clears yet: only the approval writes cleared values (review).
      await refused(tx, 'vendor_bill_lines_draft_only', clear(big.id, '11760000.00'))
      await to(tx, w, bill.id, 'approved')
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp
          .update(vendorBillReceiptLines)
          .set({ clearedNgn: '1.00', quantity: '1' })
          .where(eq(vendorBillReceiptLines.id, big.id)),
      )
      await clear(big.id, '11760000.00')(tx)
      await refused(tx, 'vendor_bill_lines_draft_only', clear(big.id, '1.00'))
    }),
  )

  it('clears nothing on a bill approved in an earlier transaction', T, () =>
    withRollback(async (tx) => {
      const { w, bill, small } = await waiting(tx)
      await tx
        .update(vendorBills)
        .set({
          status: 'approved',
          version: 3,
          approvedAt: new Date('2026-12-11T00:00:00Z'),
          approvedByUserId: w.org.owner.id,
          vatOnCosts: 'add_to_cost',
        })
        .where(eq(vendorBills.id, bill.id))
      await refused(tx, 'vendor_bill_lines_draft_only', clear(small.id, '7840000.00'))
    }),
  )

  it('commits no approved bill without its entry', T, () =>
    withRollback(async (tx) => {
      const { w, bill } = await waiting(tx)
      await refused(
        tx,
        'vendor_bills_posted',
        await move(tx, w, bill.id, 'approved'),
        'vendor_bills_posted',
      )
    }),
  )

  it('refuses VAT at any figure but the rule’s, or with no rule, even when totals add up', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      const head = (set: Partial<typeof vendorBills.$inferInsert>) => async (sp: DbOrTx) =>
        sp
          .update(vendorBills)
          .set({ ...set, version: 2 })
          .where(eq(vendorBills.id, bill.id))
      // Line and header agree with each other, but not with 7.5%.
      await refused(
        tx,
        'vendor_bills_totals',
        async (sp) => {
          await sp
            .update(vendorBillLines)
            .set({ vatAmount: '1.00' })
            .where(eq(vendorBillLines.billId, bill.id))
          await head({ vatAmount: '1.00', total: '9800001.00', invoiceTotal: '9800001.00' })(sp)
        },
        TOTALS,
      )
      await refused(tx, 'vendor_bills_totals', head({ vatRuleId: null, vatRate: null }), TOTALS)
    }),
  )

  it('holds the rounding line under ₦1.00 and the total to its parts', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await draft(w)
      for (const set of [
        { roundingAmount: '1.00', total: '10535001.00', invoiceTotal: '10535001.00' },
        { roundingAmount: '-1.00', total: '10534999.00', invoiceTotal: '10534999.00' },
        { total: '10535000.01' },
      ]) {
        const e = await run(tx, (sp) =>
          sp
            .update(vendorBills)
            .set({ ...set, version: 2 })
            .where(eq(vendorBills.id, bill.id)),
        )
        expect((e as { cause?: { code?: string } } | null)?.cause?.code, JSON.stringify(set)).toBe(
          '23514',
        )
      }
    }),
  )
})
