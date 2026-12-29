import { WHT_CATEGORIES } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { goodsReceipts, vendorBillLines, vendorBillReceiptLines, vendorBills } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { createOrganization, createVendor } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { billsWorld, type BillsWorld as World } from './bills.test-world'

type BillsWorld = World & { tx: DbOrTx }

// 0108's guards on the bill tables (Finance slice 8 plan §3), each hit with a raw write the
// services never make, inside a savepoint so the test's transaction carries on. At-commit checks
// are made immediate inside the savepoint, by name, so only the guard under test speaks. The
// posting guards (vendor_bills_posted, journal_entries_vendor_bill) are PR 2's to test with the
// approval that posts.

const T = { timeout: 60_000 }

async function attempt(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>, atCommit?: string) {
  const e = await tx
    .transaction(async (sp) => {
      await write(sp)
      if (atCommit) await sp.execute(sql`set constraints ${sql.raw(atCommit)} immediate`)
    })
    .then(() => null)
    .catch((err: unknown) => err)
  if (atCommit) await tx.execute(sql`set constraints ${sql.raw(atCommit)} deferred`)
  return e
}

async function refused(
  tx: DbOrTx,
  name: GuardName,
  write: (sp: DbOrTx) => Promise<unknown>,
  atCommit?: string,
) {
  const e = await attempt(tx, write, atCommit)
  expect(
    isGuardViolation(e, name),
    `${name}: ${String((e as { cause?: unknown })?.cause ?? e)}`,
  ).toBe(true)
}

/** A draft for 1,000 bags (₦9,800 + 7.5%), made through the service. */
async function draft(w: BillsWorld) {
  const bill = await w
    .client()
    .finance.bills.create(
      w.poBill(
        { invoiceTotal: '10535000.00', invoiceFileId: (await w.invoiceFile()).id },
        { quantity: '1000' },
      ),
    )
  const [line] = await linesOf(w, bill.id)
  if (!line) throw new Error('no line')
  return { bill, line }
}

async function linesOf(w: BillsWorld, billId: string) {
  return w.tx
    .select()
    .from(vendorBillLines)
    .where(and(eq(vendorBillLines.organizationId, w.org.id), eq(vendorBillLines.billId, billId)))
}

const where = (w: BillsWorld, id: string) =>
  and(eq(vendorBills.organizationId, w.org.id), eq(vendorBills.id, id))

describe('vendor_bills_flow', () => {
  it(
    'never deletes a bill, keeps its identity, moves status only forward and version by one',
    T,
    () =>
      withRollback(async (tx) => {
        const w = { ...(await billsWorld(tx)), tx }
        // Truncating would lock every bill table under the files run alongside (a flake), so the
        // statement guard is read from the catalogue instead; the scoped delete below is refused.
        const truncate = await tx.execute<{ fn: string }>(sql`
          select p.proname as fn from pg_trigger t join pg_proc p on p.oid = t.tgfoid
          where t.tgrelid = 'vendor_bills'::regclass and t.tgname = 'vendor_bills_no_truncate'
            and (t.tgtype & 32) <> 0`)
        expect(truncate.rows).toEqual([{ fn: 'vendor_bills_flow' }])
        const { bill } = await draft(w)
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp.delete(vendorBills).where(where(w, bill.id)),
        )
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp.update(vendorBills).set({ number: 'BILL-0099', version: 2 }).where(where(w, bill.id)),
        )
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp.update(vendorBills).set({ status: 'approved', version: 2 }).where(where(w, bill.id)),
        )
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp
            .update(vendorBills)
            .set({ note: 'Skipped a version', version: 5 })
            .where(where(w, bill.id)),
        )
        // Voided, it never changes again.
        await tx
          .update(vendorBills)
          .set({
            status: 'void',
            version: 2,
            voidedAt: new Date(),
            voidedByUserId: w.tunde.user.id,
            voidReason: 'Entered twice',
          })
          .where(where(w, bill.id))
        await refused(tx, 'vendor_bills_flow', (sp) =>
          sp.update(vendorBills).set({ note: 'After void', version: 3 }).where(where(w, bill.id)),
        )
      }),
  )
})

describe('vendor_bills_open', () => {
  it('waits for the books and refuses a date in a locked month', T, () =>
    withRollback(async (tx) => {
      const w = { ...(await billsWorld(tx)), tx }
      const { bill } = await draft(w)
      const row = await w.billRow(bill.id)
      const { id: _id, number: _n, invoiceKey: _k, createdAt: _c, updatedAt: _u, ...copy } = row
      await refused(tx, 'vendor_bills_open', (sp) =>
        sp.insert(vendorBills).values({
          ...copy,
          entityId: w.parkview.id,
          number: 'BILL-0500',
          invoiceNumber: 'P-1',
          purchaseOrderId: null,
        }),
      )
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await refused(tx, 'ledger_source_open', (sp) =>
        sp
          .update(vendorBills)
          .set({ billDate: '2026-12-05', invoiceDate: '2026-12-05', version: 2 })
          .where(where(w, bill.id)),
      )
    }),
  )
})

describe('vendor_bill_lines_draft_only', () => {
  it('changes lines and takes only on a draft, and clears nothing on one', T, () =>
    withRollback(async (tx) => {
      const w = { ...(await billsWorld(tx)), tx }
      const { bill, line } = await draft(w)
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp
          .update(vendorBillLines)
          .set({ clearedNgn: '9800000.00' })
          .where(eq(vendorBillLines.id, line.id)),
      )
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp.update(vendorBillLines).set({ billId: w.po.id }).where(eq(vendorBillLines.id, line.id)),
      )
      // Waiting needs an approval request (PR 2); a void bill is past draft just the same.
      await tx
        .update(vendorBills)
        .set({
          status: 'void',
          version: 2,
          voidedAt: new Date(),
          voidedByUserId: w.tunde.user.id,
          voidReason: 'Entered twice',
        })
        .where(where(w, bill.id))
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp
          .update(vendorBillLines)
          .set({ description: 'Changed' })
          .where(eq(vendorBillLines.id, line.id)),
      )
      await refused(tx, 'vendor_bill_lines_draft_only', (sp) =>
        sp.delete(vendorBillReceiptLines).where(eq(vendorBillReceiptLines.billId, bill.id)),
      )
      // The approval's own write of the cleared value is PR 2's to test.
    }),
  )
})

describe('vendor_bill_lines_check', () => {
  it(
    'keeps PO lines on the bill’s PO with its project, phase and rate, and accounts allowed',
    T,
    () =>
      withRollback(async (tx) => {
        const w = { ...(await billsWorld(tx)), tx }
        const { line } = await draft(w)
        const set = (s: Partial<typeof vendorBillLines.$inferInsert>) => (sp: DbOrTx) =>
          sp.update(vendorBillLines).set(s).where(eq(vendorBillLines.id, line.id))
        await refused(tx, 'vendor_bill_lines_check', set({ poRate: '9900.00' }))
        await refused(
          tx,
          'vendor_bill_lines_check',
          set({ phaseId: w.project.phaseOf('superstructure').id }),
        )
        const account = (code: string) => async (sp: DbOrTx) =>
          sp
            .update(vendorBillLines)
            .set({
              kind: 'account',
              purchaseOrderLineId: null,
              projectId: null,
              phaseId: null,
              costRole: null,
              unit: null,
              quantity: null,
              rate: null,
              poRate: null,
              accountId: await w.accountId(code),
            })
            .where(eq(vendorBillLines.id, line.id))
        // Trade payables (control), the bank, retention payable and an income account.
        for (const code of ['2100', '1100', '2310', '4100']) {
          await refused(tx, 'vendor_bill_lines_check', account(code))
        }
        // An old-books line is only ever the accrued expenses account.
        await refused(tx, 'vendor_bill_lines_check', async (sp) =>
          sp
            .update(vendorBillLines)
            .set({
              kind: 'old_books',
              purchaseOrderLineId: null,
              projectId: null,
              phaseId: null,
              costRole: null,
              unit: null,
              quantity: null,
              rate: null,
              poRate: null,
              vatAmount: '0',
              accountId: await w.accountId('6100'),
            })
            .where(eq(vendorBillLines.id, line.id)),
        )
      }),
  )
})

describe('vendor_bill_receipt_lines_check', () => {
  it('takes no more than a delivery accepted, and never a reversed or another vendor’s', T, () =>
    withRollback(async (tx) => {
      const w = { ...(await billsWorld(tx)), tx }
      const { line } = await draft(w)
      const [take] = await tx
        .select()
        .from(vendorBillReceiptLines)
        .where(eq(vendorBillReceiptLines.billLineId, line.id))
      if (!take) throw new Error('no take')
      // GRN-0001 accepted 1,200; this take holds 1,000 of it.
      await refused(tx, 'vendor_bill_receipt_lines_check', (sp) =>
        sp
          .update(vendorBillReceiptLines)
          .set({ quantity: '1200.001' })
          .where(eq(vendorBillReceiptLines.id, take.id)),
      )
      const grn2Line = w.grn2.lines[0]
      if (!grn2Line) throw new Error('no GRN-0002 line')
      await refused(tx, 'vendor_bill_receipt_lines_check', (sp) =>
        sp
          .update(vendorBillReceiptLines)
          .set({ goodsReceiptLineId: grn2Line.id })
          .where(eq(vendorBillReceiptLines.id, take.id)),
      )
      // GRN-0002 isn't on the draft (1,000 came from GRN-0001), so it can be reversed; then no
      // bill takes it.
      await tx
        .update(goodsReceipts)
        .set({ reversedAt: new Date(), reversedByUserId: w.org.owner.id, reversedReason: 'Wrong' })
        .where(eq(goodsReceipts.id, w.grn2.id))
      await refused(tx, 'vendor_bill_receipt_lines_check', (sp) =>
        sp.insert(vendorBillReceiptLines).values({
          ...take,
          id: undefined,
          goodsReceiptId: w.grn2.id,
          goodsReceiptLineId: grn2Line.id,
          quantity: '1',
          createdAt: undefined,
          updatedAt: undefined,
        }),
      )
    }),
  )

  it('refuses reversing a delivery a bill takes, at the table', T, () =>
    withRollback(async (tx) => {
      const w = { ...(await billsWorld(tx)), tx }
      await draft(w)
      await refused(tx, 'goods_receipts_not_billed', (sp) =>
        sp
          .update(goodsReceipts)
          .set({
            reversedAt: new Date(),
            reversedByUserId: w.org.owner.id,
            reversedReason: 'Wrong',
          })
          .where(eq(goodsReceipts.id, w.grn1.id)),
      )
    }),
  )
})

describe('vendor_bills_totals', () => {
  it('holds subtotal and VAT to the lines’, with at least one line, at commit', T, () =>
    withRollback(async (tx) => {
      const w = { ...(await billsWorld(tx)), tx }
      const { bill, line } = await draft(w)
      await refused(
        tx,
        'vendor_bills_totals',
        (sp) =>
          sp
            .update(vendorBillLines)
            .set({ vatAmount: '735000.01' })
            .where(eq(vendorBillLines.id, line.id)),
        'vendor_bills_totals, vendor_bill_lines_totals',
      )
      await refused(
        tx,
        'vendor_bills_totals',
        (sp) =>
          sp
            .update(vendorBills)
            .set({
              subtotal: '9800000.01',
              total: '10535000.01',
              invoiceTotal: '10535000.01',
              version: 2,
            })
            .where(where(w, bill.id)),
        'vendor_bills_totals, vendor_bill_lines_totals',
      )
      await refused(
        tx,
        'vendor_bills_totals',
        async (sp) => {
          await sp.delete(vendorBillReceiptLines).where(eq(vendorBillReceiptLines.billId, bill.id))
          await sp.delete(vendorBillLines).where(eq(vendorBillLines.billId, bill.id))
        },
        'vendor_bills_totals, vendor_bill_lines_totals',
      )
    }),
  )
})

describe('vendor_profiles_tax_id', () => {
  it('seals no tax ID on a company', T, () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const bua = await createVendor(tx, org)
      await refused(tx, 'vendor_profiles_tax_id', (sp) =>
        sp.execute(sql`update vendor_profiles set tax_id_ciphertext = '\\x00'::bytea
          where organization_id = ${org.id} and contact_id = ${bua.id}`),
      )
    }),
  )
})

describe('0108 seeds', () => {
  it('holds a WHT rate for every category and residency, unverified, from 1 Jan 2025', T, () =>
    withRollback(async (tx) => {
      const rows = await tx.execute<{ code: string; value: string; verified: boolean }>(sql`
        select code, value::text, verified_at is not null as verified from statutory_rules
        where code like 'wht.%' and jurisdiction = 'NG' and effective_from = '2025-01-01'`)
      const codes = rows.rows.map((r) => r.code)
      for (const category of WHT_CATEGORIES) {
        if (category === 'none') continue
        expect(codes).toContain(`wht.${category}.resident`)
        expect(codes).toContain(`wht.${category}.non_resident`)
      }
      expect(rows.rows.find((r) => r.code === 'wht.supply_goods.resident')?.value).toBe('2.0000')
      expect(rows.rows.find((r) => r.code === 'wht.building_construction.resident')?.value).toBe(
        '2.0000',
      )
    }),
  )

  it('maps accrued expenses to 2110 and gives a new organization the Approve a bill rule', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const role = await tx.execute<{ code: string }>(sql`select a.code from ledger_posting_roles r
        join ledger_accounts a on a.organization_id = r.organization_id and a.id = r.account_id
        where r.organization_id = ${w.org.id} and r.role = 'accrued_expenses'`)
      expect(role.rows).toEqual([{ code: '2110' }])
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      const rule = await tx.execute<{ min: string | null; roles: string[] }>(sql`
        select r.min_amount as min, array_agg(ro.key order by ro.key) as roles
        from approval_rules r
        join approval_rule_steps s on s.organization_id = r.organization_id and s.rule_id = r.id
        join approval_rule_step_roles sr on sr.organization_id = s.organization_id
          and sr.step_id = s.id
        join roles ro on ro.organization_id = sr.organization_id and ro.id = sr.role_id
        where r.organization_id = ${w.org.id} and r.action_key = 'finance.bill.approve'
        group by r.id, r.min_amount`)
      expect(rule.rows).toEqual([{ min: null, roles: ['finance', 'owner'] }])
    }),
  )
})
