import type { BillInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { cr, dr, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { approveAs, REASON, rulesWorld, sentAndApproved } from './bills.approve.test-world'
import { posting } from './bills.edges.test-world'

// Invoices from the old books (decision 0080): what an old-books line may clear is the company's
// 2110 balance over every contact (the openings carry none), less what draft and waiting bills
// hold. Approved bills have already debited 2110, so they are never counted twice.

const T = { timeout: 120_000 }
type World = Awaited<ReturnType<typeof rulesWorld>>

const oldBill = (w: World, invoiceNumber: string, amount: string): BillInput =>
  w.poBill({
    purchaseOrderId: null,
    invoiceNumber,
    invoiceTotal: amount,
    lines: [{ kind: 'old_books', amount, whtCategory: 'supply_goods' }],
  })

const left = async (w: World) =>
  (await w.client().finance.bills.draft({ entityId: w.victoria.id })).oldBooksBalance

describe('invoices from the old books', () => {
  it('with no 2110 balance: nothing is offered and a line is refused in words', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      expect(await left(w)).toBe('0.00')
      await expect(
        w.client().finance.bills.create(oldBill(w, 'OLD-1', '1000.00')),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Nothing from the old books is left to bill on Accrued expenses.',
        data: { reason: 'old_books_over', position: 1, field: 'amount', left: '0.00' },
      })
    }),
  )

  it('offers a 2110 opening balance with no contact; drafts hold what they bill', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await w.oldBooksOpening('3500000.00')
      expect(await left(w)).toBe('3500000.00')
      const a = await w.client().finance.bills.create(oldBill(w, 'OLD-1', '2000000.00'))
      expect(await left(w)).toBe('1500000.00')
      await expect(
        w.client().finance.bills.create(oldBill(w, 'OLD-2', '1500000.01')),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Only ₦1,500,000.00 from the old books is left to bill on Accrued expenses.',
        data: { reason: 'old_books_over', left: '1500000.00' },
      })
      await w.client().finance.bills.create(oldBill(w, 'OLD-2', '1500000.00'))
      expect(await left(w)).toBe('0.00')
      // Editing a draft leaves its own hold out of what it may take.
      const { entityId: _e, ...fields } = oldBill(w, 'OLD-1', '2000000.00')
      await w.client().finance.bills.update({ ...fields, id: a.id, version: a.version })
      // A void draft frees its hold.
      await w
        .client()
        .finance.bills.void({ id: a.id, version: a.version + 1, reason: 'Entered twice' })
      expect(await left(w)).toBe('2000000.00')
    }),
  )

  it('a draft being edited gets its own hold back from the server, and only a draft', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await w.oldBooksOpening('3000000.00')
      const a = await w.client().finance.bills.create(oldBill(w, 'OLD-1', '3000000.00'))
      const draft = (billId: string) =>
        w.client().finance.bills.draft({ entityId: w.victoria.id, billId })
      expect(await left(w)).toBe('0.00')
      expect((await draft(a.id)).oldBooksBalance).toBe('3000000.00')
      // Sent, it's no longer the form's to change: its hold stays taken off.
      const file = await w.invoiceFile()
      const { entityId: _e, ...fields } = oldBill(w, 'OLD-1', '3000000.00')
      const withFile = await w
        .client()
        .finance.bills.update({ ...fields, invoiceFileId: file.id, id: a.id, version: a.version })
      await w.client().finance.bills.send({ id: a.id, version: withFile.version, reason: REASON })
      expect((await draft(a.id)).oldBooksBalance).toBe('0.00')
    }),
  )

  it('an approved bill is inside the 2110 balance, never counted twice', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await w.oldBooksOpening('3500000.00')
      const { id } = await sentAndApproved(w, tx, oldBill(w, 'OLD-1', '2000000.00'))
      expect((await posting(tx, w.org.id, id)).map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2110', '2000000.00', '0.00'],
        ['2100', '0.00', '2000000.00'],
      ])
      expect(await left(w)).toBe('1500000.00')
    }),
  )

  it('refuses approval when 2110 fell below the bill since sending; nothing posts', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await w.oldBooksOpening('3500000.00')
      const file = await w.invoiceFile()
      const made = await w.client().finance.bills.create({
        ...oldBill(w, 'OLD-1', '3500000.00'),
        invoiceFileId: file.id,
      })
      const sent = await w
        .client()
        .finance.bills.send({ id: made.id, version: made.version, reason: REASON })
      // A journal paid ₦1,000 of the old invoices another way.
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(await w.accountId('2110'), '1000.00'), cr(await w.accountId('3200'), '1000.00')],
      })
      await expect(
        approveAs(await w.ctx(w.org.owner), sent.bill.waiting?.requestId ?? ''),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await posting(tx, w.org.id, made.id)).toEqual([])
      expect(await w.client().finance.bills.get({ id: made.id })).toMatchObject({
        status: 'draft',
        cameBack: {
          kind: 'stale',
          note: 'Only ₦3,499,000.00 from the old books is left to bill on Accrued expenses.',
        },
      })
    }),
  )
})
