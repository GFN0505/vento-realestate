import { INVOICE_KEY_IGNORED, invoiceKey } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createPurchaseOrder, createVendor } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { billsWorld, DUE, INVOICE_DATE } from './bills.test-world'

// Recording and changing a draft bill (Finance slice 8 plan §2 rules 1–10, §5 "Create and update
// a draft"; decision 0079): through the real procedures as Tunde (Finance).

const T = { timeout: 60_000 }

describe('bills.create from a PO', () => {
  it('records BILL-0001, takes the oldest delivery first and works out VAT and totals', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await w.client().finance.bills.create(w.poBill())
      expect(bill).toMatchObject({
        number: 'BILL-0001',
        status: 'draft',
        version: 1,
        companyName: 'Victoria Gardens Dev. Ltd',
        vendor: { name: 'BUA Distributors Ltd' },
        purchaseOrder: w.po.reference,
        totals: {
          subtotal: '19600000.00',
          vat: '1470000.00',
          rounding: '0.00',
          total: '21070000.00',
          invoiceTotal: '21070000.00',
        },
        vatRule: { rate: '7.5000' },
        dueWords: expect.any(String),
        // Today's rule: BUA has no TIN in the world, so 2% is doubled to 4% (bills.wht-preview).
        whtPreview: { total: '784000.00', verified: false },
        entry: null,
        can: { edit: true, send: false, void: true },
      })
      expect(bill.lines[0]).toMatchObject({
        kind: 'po',
        quantity: '2000.000',
        rate: '9800.00',
        poRate: '9800.00',
        rateDiffers: null,
        amount: '19600000.00',
        vat: 'standard',
        vatAmount: '1470000.00',
        clearedNgn: null,
      })
      expect(await w.takes(bill.id)).toEqual([
        { reference: w.grn1.reference, quantity: '1200.000' },
        { reference: w.grn2.reference, quantity: '800.000' },
      ])
      expect(bill.match?.lines[0]).toMatchObject({
        received: '2000.000',
        billedBefore: '0.000',
        heldByOthers: '0.000',
        thisBill: '2000.000',
        result: 'matches',
      })
      expect(bill.history).toEqual([
        expect.objectContaining({ kind: 'created', by: 'Tunde Bakare' }),
      ])
      const audit = await tx.execute<{ after: Record<string, unknown> }>(sql`
        select after from audit_events
        where organization_id = ${w.org.id} and action = 'finance.bill.created'`)
      expect(audit.rows[0]?.after).toMatchObject({ total: '21070000.00', lineCount: 1 })
      // Nothing posts for a draft.
      const posted = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from journal_entries where organization_id = ${w.org.id} and source_type = 'vendor_bill'`)
      expect(posted.rows[0]?.n).toBe(0)
    }),
  )

  it('takes the invoice total within ₦1.00 as rounding, either way, and refuses ₦1.00', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const above = await bills.create(
        w.poBill({ invoiceTotal: '10535000.40' }, { quantity: '1000' }),
      )
      expect(above.totals).toMatchObject({ rounding: '0.40', total: '10535000.40' })
      await expect(
        bills.create(
          w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '10535001.00' }, { quantity: '1000' }),
        ),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'invoice_total_differs', field: 'invoiceTotal' },
        message:
          'The lines come to ₦10,535,000.00 and the invoice says ₦10,535,001.00. Check the lines or the invoice total.',
      })
      const below = await bills.create(
        w.poBill({ invoiceNumber: 'INV-3', invoiceTotal: '10534999.60' }, { quantity: '1000' }),
      )
      expect(below.totals).toMatchObject({ rounding: '-0.40', total: '10534999.60' })
    }),
  )

  it('holds what a draft takes, so a second bill sees only what is left (Q5)', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      await bills.create(w.poBill({ invoiceTotal: '13695500.00' }, { quantity: '1300' }))
      const unbilled = await bills.unbilled({ purchaseOrderId: w.po.id })
      expect(unbilled.lines[0]).toMatchObject({
        received: '2000.000',
        billed: '0.000',
        held: '1300.000',
        available: '700.000',
      })
      await expect(
        bills.create(
          w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '8428000.00' }, { quantity: '800' }),
        ),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'over_unbilled', position: 1, field: 'quantity' },
        message: `Only 700 bags are received and not billed on ${w.po.reference}.`,
      })
      const second = await bills.create(
        w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '7374500.00' }, { quantity: '700' }),
      )
      // 1,200 of GRN-0001 went to the first bill with 100 of GRN-0002; this one takes the rest.
      expect(await w.takes(second.id)).toEqual([
        { reference: w.grn2.reference, quantity: '700.000' },
      ])
    }),
  )

  it('keeps a different rate beside the PO rate in words', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bill = await w
        .client()
        .finance.bills.create(
          w.poBill({ invoiceTotal: '10642500.00' }, { quantity: '1000', rate: '9900' }),
        )
      expect(bill.lines[0]).toMatchObject({
        rate: '9900.00',
        poRate: '9800.00',
        rateDiffers: '₦9,900.00 a bag · PO says ₦9,800.00',
      })
      expect(bill.match?.lines[0]?.result).toBe('rate_differs')
      expect(bill.vatOnPo).toBe('735000.00')
    }),
  )

  it('refuses the same invoice from the same vendor, however it is typed, naming the bill', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const first = await bills.create(
        w.poBill({ invoiceTotal: '1053500.00' }, { quantity: '100' }),
      )
      await expect(
        bills.create(
          w.poBill(
            { invoiceNumber: 'bua inv/55821', invoiceTotal: '1053500.00' },
            {
              quantity: '100',
            },
          ),
        ),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'invoice_exists', bill: { id: first.id, number: 'BILL-0001' } },
        message: 'bua inv/55821 from BUA Distributors Ltd is already recorded as BILL-0001.',
      })
    }),
  )
})

describe('bills.create refusals', () => {
  it('waits for the books, refuses future and locked dates', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const parkviewBill = {
        ...w.poBill(),
        entityId: w.parkview.id,
        purchaseOrderId: null,
        lines: [
          {
            kind: 'account' as const,
            accountId: await w.accountId('6100'),
            description: 'Billboards',
            amount: '100000',
            vat: 'standard' as const,
            whtCategory: 'other_services' as const,
          },
        ],
        invoiceTotal: '107500',
      }
      await expect(bills.create(parkviewBill)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_not_started' },
        message:
          "Start Parkview Homes Ltd's books first. Bills post to the ledger, so they wait for its opening balances.",
      })
      await expect(
        bills.create(
          w.poBill({ invoiceDate: '2099-01-01', billDate: '2099-01-01', dueDate: '2099-01-01' }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'date_in_future' } })
      await expect(
        bills.create(w.poBill({ invoiceDate: '2026-11-28', billDate: '2026-11-30' })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_before_start' } })
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await expect(bills.create(w.poBill())).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
    }),
  )

  it('refuses a cancelled PO, another vendor’s PO and a PO line not on it', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const cancelled = await createPurchaseOrder(
        tx,
        w.org,
        w.project,
        { id: w.bua.id, vatRegistered: true },
        { status: 'cancelled' },
      )
      await expect(bills.create(w.poBill({ purchaseOrderId: cancelled.id }))).rejects.toMatchObject(
        {
          code: 'CONFLICT',
          data: { reason: 'po_not_billable' },
          message: `${cancelled.reference} is cancelled, so it can't be billed.`,
        },
      )
      const other = await createVendor(tx, w.org, { name: 'Dangote Cement Plc' })
      await expect(bills.create(w.poBill({ vendorId: other.id }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'po_other_vendor', field: 'purchaseOrder' },
      })
      await expect(
        bills.create(w.poBill({}, { purchaseOrderLineId: cancelled.lines[0]?.id ?? '' })),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'po_other_vendor', position: 1, field: 'line' },
      })
    }),
  )

  it(
    'takes free lines on a project, an allowed account and the old books, and refuses the rest',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await billsWorld(tx)
        const bills = w.client().finance.bills
        const base = { ...w.poBill(), vendorId: w.roofer.id, purchaseOrderId: null }
        const roofing = {
          kind: 'project' as const,
          projectId: w.project.id,
          phaseId: w.project.phaseOf('superstructure').id,
          costRole: 'wip_construction' as const,
          description: 'Roofing works, block A',
          amount: '25000000',
          vat: 'none' as const,
          whtCategory: 'building_construction' as const,
        }
        const bill = await bills.create({
          ...base,
          invoiceNumber: 'AO-001',
          invoiceTotal: '25000000',
          lines: [roofing],
        })
        expect(bill.lines[0]).toMatchObject({
          kind: 'project',
          costRole: 'wip_construction',
          vatAmount: '0.00',
          vat: 'none',
        })
        expect(bill.vatRule).toBeNull()
        // The roofer isn't VAT registered: VAT is refused.
        await expect(
          bills.create({
            ...base,
            invoiceNumber: 'AO-002',
            lines: [{ ...roofing, vat: 'standard' }],
          }),
        ).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'no_vat_reason', position: 1, field: 'vat' },
          message: "Ade Okafor isn't VAT registered, so its lines have no VAT.",
        })
        for (const code of ['2100', '1100', '2310', '2200']) {
          await expect(
            bills.create({
              ...base,
              invoiceNumber: `AO-${code}`,
              invoiceTotal: '1000',
              lines: [
                {
                  kind: 'account',
                  accountId: await w.accountId(code),
                  description: 'Not this account',
                  amount: '1000',
                  vat: 'none',
                  whtCategory: 'other_services',
                },
              ],
            }),
            code,
          ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_not_allowed' } })
        }
        await expect(
          bills.create({
            ...base,
            invoiceNumber: 'AO-1420',
            invoiceTotal: '1000',
            lines: [
              {
                kind: 'account',
                accountId: await w.accountId('1420'),
                description: 'Scaffold hire',
                amount: '1000',
                vat: 'none',
                whtCategory: 'rent',
              },
            ],
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'project_needed' } })
        await w.oldBooksOpening('3500000.00')
        const old = await bills.create({
          ...base,
          invoiceNumber: 'AO-OLD',
          invoiceTotal: '3500000',
          lines: [
            {
              kind: 'old_books',
              description: 'INV-0091 from before the books',
              amount: '3500000',
              whtCategory: 'building_construction',
            },
          ],
        })
        expect(old.lines[0]).toMatchObject({
          kind: 'old_books',
          account: { code: '2110' },
          vatAmount: '0.00',
        })
      }),
  )

  it('asks why a VAT-registered vendor’s line has no VAT', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await expect(
        w.client().finance.bills.create(w.poBill({ invoiceTotal: '19600000' }, { vat: 'none' })),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'no_vat_reason', position: 1, field: 'reason' },
        message: 'Say why there is no VAT on this line.',
      })
      const bill = await w
        .client()
        .finance.bills.create(
          w.poBill({ invoiceTotal: '19600000' }, { vat: 'none', noVatReason: 'Exempt supply' }),
        )
      expect(bill.lines[0]).toMatchObject({ vat: 'none', noVatReason: 'Exempt supply' })
    }),
  )
})

describe('bills.update', () => {
  it('replaces a draft’s lines at its version, and refuses a stale one', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const made = await bills.create(w.poBill())
      const { entityId: _company, ...fields } = w.poBill(
        { invoiceTotal: '10535000.00', note: 'First half only' },
        { quantity: '1000' },
      )
      const changed = await bills.update({ ...fields, id: made.id, version: 1 })
      expect(changed).toMatchObject({ version: 2, note: 'First half only' })
      expect(await w.takes(made.id)).toEqual([
        { reference: w.grn1.reference, quantity: '1000.000' },
      ])
      expect(changed.history.map((h) => h.kind)).toEqual(['created', 'updated'])
      await expect(bills.update({ ...fields, id: made.id, version: 1 })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale' },
      })
      // Its own takes count as available to it: 2,000 again fits.
      const { entityId: _again, ...whole } = w.poBill()
      const back = await bills.update({ ...whole, id: made.id, version: 2 })
      expect(back.totals.total).toBe('21070000.00')
    }),
  )

  it('attaches the invoice once, and keeps it on a later save', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const file = await w.invoiceFile()
      const made = await bills.create(w.poBill({ invoiceFileId: file.id }))
      expect(made.invoiceFile).toMatchObject({ id: file.id, name: 'BUA-INV-55821.pdf' })
      expect(made.can.send).toBe(true)
      const { entityId: _company, ...fields } = w.poBill({ invoiceFileId: file.id })
      const again = await bills.update({ ...fields, id: made.id, version: 1 })
      expect(again.invoiceFile?.id).toBe(file.id)
    }),
  )

  it('lists To pay by due date and drafts newest first, with due words', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      await bills.create(w.poBill({ invoiceTotal: '1053500.00' }, { quantity: '100' }))
      expect((await bills.list({})).total).toBe(0)
      const drafts = await bills.list({ chip: 'drafts' })
      expect(drafts.items).toEqual([
        expect.objectContaining({
          number: 'BILL-0001',
          invoiceDate: INVOICE_DATE,
          dueDate: DUE,
          status: 'draft',
          overdue: false,
        }),
      ])
      expect((await bills.list({ chip: 'all', search: '55821' })).total).toBe(1)
      expect((await bills.list({ chip: 'all', vendorId: w.roofer.id })).total).toBe(0)
      expect((await bills.list({ chip: 'all', projectId: w.project.id })).total).toBe(1)
    }),
  )

  it('opens New bill on the PO with its unbilled goods and the vendor’s tax', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const draft = await w.client().finance.bills.draft({ purchaseOrderId: w.po.id })
      expect(draft).toMatchObject({
        entityId: w.victoria.id,
        books: 'posting',
        vendor: { name: 'BUA Distributors Ltd', vatRegistered: true, taxId: null },
        purchaseOrders: [{ reference: w.po.reference, available: '2000.000', unit: 'bag' }],
        purchaseOrder: { lines: [{ available: '2000.000' }] },
        vatRule: { rate: '7.5000' },
        oldBooksBalance: '0.00',
      })
    }),
  )
})

describe('isBilled (goods received)', () => {
  it('refuses to reverse a delivery a draft takes, naming the bill', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await w.client().finance.bills.create(w.poBill())
      await expect(
        w.client(w.org.owner).projects.goods.reverse({
          id: w.grn1.id,
          reason: 'Wrong delivery note',
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'goods_billed' },
        message: `${w.grn1.reference} is billed on BILL-0001. Void the bill first.`,
      })
    }),
  )
})

describe('invoice numbers compare alike in the service and the database (rule 3)', () => {
  it('refuses the same invoice typed again with a zero-width space in it', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const made = await bills.create(
        w.poBill(
          { invoiceNumber: 'BUA\u200bINV-55821', invoiceTotal: '1053500.00' },
          { quantity: '100' },
        ),
      )
      await expect(
        bills.create(
          w.poBill(
            { invoiceNumber: 'BUA-INV-55821', invoiceTotal: '1053500.00' },
            { quantity: '100' },
          ),
        ),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'invoice_exists', bill: { id: made.id } },
      })
    }),
  )

  it('stores the same key the shared invoiceKey works out, character for character', T, () =>
    withRollback(async (tx) => {
      const typed = [
        'bua inv/55821',
        'AO\u00a055821',
        'AO\u2007558\u202f21',
        'AO\u200b\u200c\u200d\ufeff55821',
        'inv-ä1',
        'A\u2003B',
        'a.b-c/d',
      ]
      const keys = await tx.execute<{ typed: string; key: string }>(sql`
        select t as typed, translate(regexp_replace(t,
          ${sql.raw(`'[${INVOICE_KEY_IGNORED}]'`)}, '', 'g'),
          'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') as key
        from unnest(${sql.raw(`array[${typed.map((t) => `'${t}'`).join(', ')}]`)}::text[]) t`)
      expect(keys.rows).toEqual(typed.map((t) => ({ typed: t, key: invoiceKey(t) })))
      // And the column is that expression.
      const column = await tx.execute<{ expr: string }>(sql`
        select pg_get_expr(d.adbin, d.adrelid) as expr from pg_attrdef d
        join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        where d.adrelid = 'vendor_bills'::regclass and a.attname = 'invoice_key'`)
      expect(column.rows[0]?.expr).toContain('translate(regexp_replace(invoice_number')
      expect(column.rows[0]?.expr).toContain('\\u200b-\\u200d')
    }),
  )
})

describe('property under development (rule 6)', () => {
  it('needs a project on every account line, whatever the account requires', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const fees = {
        kind: 'account' as const,
        accountId: await w.accountId('1430'),
        description: 'Architect’s fee, stage 2',
        amount: '500000',
        vat: 'standard' as const,
        whtCategory: 'professional_services' as const,
      }
      const base = { ...w.poBill(), purchaseOrderId: null, invoiceTotal: '537500' }
      await expect(
        w.client().finance.bills.create({ ...base, invoiceNumber: 'ARC-1', lines: [fees] }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'project_needed', position: 1, field: 'project' },
      })
      const bill = await w.client().finance.bills.create({
        ...base,
        invoiceNumber: 'ARC-2',
        lines: [{ ...fees, projectId: w.project.id }],
      })
      // The guard says the same for a raw write that drops the project.
      const raw = await tx
        .transaction((sp) =>
          sp.execute(sql`update vendor_bill_lines set project_id = null
            where organization_id = ${w.org.id} and bill_id = ${bill.id}`),
        )
        .then(() => null)
        .catch((e: unknown) => e)
      expect(isGuardViolation(raw, 'vendor_bill_lines_check')).toBe(true)
    }),
  )

  it('keeps every bill line off 1690 Accumulated depreciation', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await expect(
        w.client().finance.bills.create({
          ...w.poBill(),
          purchaseOrderId: null,
          invoiceNumber: 'DEP-1',
          invoiceTotal: '1075',
          lines: [
            {
              kind: 'account',
              accountId: await w.accountId('1690'),
              description: 'Not a cost',
              amount: '1000',
              vat: 'standard',
              whtCategory: 'other_services',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_not_allowed' } })
    }),
  )
})

describe('a PO line under half a kobo', () => {
  it('is refused in words, naming the line', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await expect(
        w
          .client()
          .finance.bills.create(
            w.poBill({ invoiceTotal: '0.50' }, { quantity: '0.001', rate: '1' }),
          ),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'This line comes to less than ₦0.01. Check the quantity and the rate.',
        data: { reason: 'line_amount_zero', position: 1, field: 'quantity' },
      })
    }),
  )
})

describe('over_unbilled data', () => {
  it('names the PO line and what is left on it, as the contract says', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await expect(
        w
          .client()
          .finance.bills.create(w.poBill({ invoiceTotal: '21080535.00' }, { quantity: '2001' })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'over_unbilled', poLineId: w.poLine.id, left: '2000.000' },
      })
    }),
  )
})

describe('the update audit row', () => {
  it('keeps each line’s kind, target, amount and VAT, and no description', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const made = await bills.create(w.poBill())
      const first = await w.invoiceFile()
      const { entityId: _c, ...fields } = w.poBill(
        { invoiceTotal: '10535000.00', invoiceFileId: first.id },
        { quantity: '1000' },
      )
      await bills.update({ ...fields, id: made.id, version: 1 })
      const second = await w.invoiceFile()
      await bills.update({ ...fields, invoiceFileId: second.id, id: made.id, version: 2 })
      const rows = await tx.execute<{
        before: { lines: unknown[] }
        after: { lines: unknown[] }
        metadata: Record<string, unknown>
      }>(sql`select before, after, metadata from audit_events
        where organization_id = ${w.org.id} and action = 'finance.bill.updated'
        order by created_at, id`)
      expect(rows.rows[0]?.before.lines).toEqual([
        { kind: 'po', target: w.poLine.id, amount: '19600000.00', vat: '1470000.00' },
      ])
      expect(rows.rows[0]?.after.lines).toEqual([
        { kind: 'po', target: w.poLine.id, amount: '9800000.00', vat: '735000.00' },
      ])
      expect(JSON.stringify(rows.rows)).not.toContain('Cement')
      // The second save replaced the invoice: the row names the file it superseded.
      expect(rows.rows[1]?.metadata).toMatchObject({
        invoiceFileReplaced: { from: first.id, to: second.id },
      })
    }),
  )
})
