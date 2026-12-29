import { type BillInput, type BillLineInput, billInput } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { goodsReceipts, ledgerAccounts, projects, vendorBillLines, vendorBills } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import {
  createMember,
  createOrganization,
  createProject,
  createReadyFile,
  createVendor,
} from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { type BillsWorld, billsWorld } from './bills.test-world'
import { createBill } from './draft'

// Draft bills at their limits (Finance slice 8 plan §2 rules 2–8, §5; decisions 0079, 0080): the
// cases bills.draft.test.ts leaves out.

const T = { timeout: 120_000 }

afterEach(() => {
  vi.useRealTimers()
})

type Fields = Partial<Omit<BillInput, 'lines'>>

const projectLine = (w: BillsWorld, over: Record<string, unknown> = {}) =>
  ({
    kind: 'project',
    projectId: w.project.id,
    phaseId: w.project.phaseOf('superstructure').id,
    costRole: 'wip_construction',
    description: 'Roofing works',
    amount: '1000',
    vat: 'none',
    whtCategory: 'building_construction',
    ...over,
  }) as BillLineInput

/** A bill from the roofer (not VAT registered) with free lines. */
const freeBill = (w: BillsWorld, lines: BillLineInput[], over: Fields = {}): BillInput => ({
  ...w.poBill(),
  vendorId: w.roofer.id,
  purchaseOrderId: null,
  invoiceNumber: 'AO-1',
  invoiceTotal: '1000',
  lines,
  ...over,
})

const billCount = async (tx: DbOrTx, org: string) =>
  (
    await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from vendor_bills where organization_id = ${org}`,
    )
  ).rows[0]?.n

/** Creating through the service: no per-person write limit in the way of long loops. */
const create = async (w: BillsWorld, input: BillInput) =>
  createBill(await w.ctx(), billInput.parse(input))

describe('the invoice total against the lines (rule 8)', () => {
  it('accepts ₦0.99 either way and refuses exactly ₦1.00 below', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const line = [projectLine(w, { amount: '1000' })]
      const up = await bills.create(freeBill(w, line, { invoiceTotal: '1000.99' }))
      expect(up.totals).toMatchObject({ rounding: '0.99', total: '1000.99', subtotal: '1000.00' })
      const down = await bills.create(
        freeBill(w, line, { invoiceNumber: 'AO-2', invoiceTotal: '999.01' }),
      )
      expect(down.totals).toMatchObject({ rounding: '-0.99', total: '999.01' })
      await expect(
        bills.create(freeBill(w, line, { invoiceNumber: 'AO-3', invoiceTotal: '999.00' })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'invoice_total_differs' } })
    }),
  )

  it('rounds VAT line by line, half a kobo up, and sends money as 2-dp strings', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      // 7.5% of ₦0.20 is ₦0.015 → ₦0.02 on each line: ₦0.04, not round(₦0.03) on the sum.
      const line = projectLine(w, { amount: '0.2', vat: 'standard' })
      const bill = await w.client().finance.bills.create({
        ...freeBill(w, [line, line]),
        vendorId: w.bua.id,
        invoiceTotal: '0.44',
      })
      expect(bill.lines.map((l) => l.vatAmount)).toEqual(['0.02', '0.02'])
      expect(bill.totals).toEqual({
        subtotal: '0.40',
        vat: '0.04',
        rounding: '0.00',
        total: '0.44',
        invoiceTotal: '0.44',
      })
      expect(typeof bill.total).toBe('string')
      expect(bill.lines.map((l) => typeof l.amount)).toEqual(['string', 'string'])
    }),
  )

  it('refuses amounts too large for the books without writing anything', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const huge = projectLine(w, { amount: '999999999999.99' })
      await expect(
        w.client().finance.bills.create(freeBill(w, [huge, huge], { invoiceTotal: '1000' })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'amount_too_large' } })
      expect(await billCount(tx, w.org.id)).toBe(0)
    }),
  )

  it('refuses a PO line worth less than half a kobo with words, not a server error', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      // 0.001 bags at ₦1.00 is ₦0.001, which rounds to ₦0.00: no line can be for nothing.
      const error = await w
        .client()
        .finance.bills.create(
          w.poBill({ invoiceTotal: '0.50' }, { quantity: '0.001', rate: '1', vat: 'standard' }),
        )
        .then(() => null)
        .catch((e: unknown) => e as { code?: string; message?: string; cause?: unknown })
      expect(error, 'the line is refused').not.toBeNull()
      expect(error?.code, String(error?.cause ?? error?.message)).toMatch(/BAD_REQUEST|CONFLICT/)
    }),
  )

  it('refuses zero quantities, rates, amounts and totals, and too many decimals', () => {
    const base = {
      entityId: '01936f1e-8b2a-7c3d-9e4f-000000000001',
      vendorId: '01936f1e-8b2a-7c3d-9e4f-000000000002',
      purchaseOrderId: '01936f1e-8b2a-7c3d-9e4f-000000000003',
      invoiceNumber: 'X',
      invoiceDate: '2026-12-10',
      billDate: '2026-12-10',
      dueDate: '2026-12-10',
      invoiceTotal: '1',
      invoiceFileId: null,
    }
    const po = {
      kind: 'po' as const,
      purchaseOrderLineId: '01936f1e-8b2a-7c3d-9e4f-000000000004',
      quantity: '1',
      rate: '1',
      vat: 'none' as const,
      whtCategory: 'none' as const,
    }
    const ok = (over: object, line: object = {}) =>
      billInput.safeParse({ ...base, ...over, lines: [{ ...po, ...line }] }).success
    expect(ok({})).toBe(true)
    expect(ok({ invoiceTotal: '0' })).toBe(false)
    expect(ok({ invoiceTotal: '-1' })).toBe(false)
    expect(ok({}, { quantity: '0' })).toBe(false)
    expect(ok({}, { quantity: '1.0001' })).toBe(false)
    expect(ok({}, { rate: '0.00' })).toBe(false)
    expect(ok({}, { rate: '1.005' })).toBe(false)
    expect(ok({ billDate: '2026-12-09' })).toBe(false)
    expect(ok({ dueDate: '2026-12-09' })).toBe(false)
    expect(ok({ purchaseOrderId: null })).toBe(false)
    expect(ok({}, { vat: 'standard', noVatReason: 'Exempt' })).toBe(false)
    expect(billInput.safeParse({ ...base, lines: Array(101).fill(po) }).success).toBe(false)
    // An old-books line has no VAT to set.
    expect(
      billInput.safeParse({
        ...base,
        lines: [
          {
            kind: 'old_books',
            description: 'Old',
            amount: '1',
            vat: 'standard',
            whtCategory: 'none',
          },
        ],
      }).success,
    ).toBe(false)
  })
})

describe('VAT comes from the rule on the bill date (rule 7)', () => {
  it('uses the rate in force on the bill date, not today’s or the PO’s', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await tx.execute(sql`update statutory_rules set effective_to = '2026-12-10'
        where code = 'vat.standard_rate' and jurisdiction = 'NG' and effective_to is null`)
      await tx.execute(sql`insert into statutory_rules
        (code, jurisdiction, value, unit, effective_from, source)
        values ('vat.standard_rate', 'NG', 10, 'percent', '2026-12-10', 'Test rule')`)
      const bills = w.client().finance.bills
      const before = await bills.create(
        w.poBill(
          { invoiceDate: '2026-12-09', billDate: '2026-12-09', invoiceTotal: '10535000' },
          { quantity: '1000' },
        ),
      )
      expect(before.vatRule?.rate).toBe('7.5000')
      expect(before.totals.vat).toBe('735000.00')
      const on = await bills.create(
        w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '10780000' }, { quantity: '1000' }),
      )
      expect(on.vatRule?.rate).toBe('10.0000')
      expect(on.totals.vat).toBe('980000.00')
      expect(on.vatOnPo).toBe('735000.00')
    }),
  )

  it('bills.draft reads the rule on the bill date the form has typed, else today', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await tx.execute(sql`update statutory_rules set effective_to = '2026-12-10'
        where code = 'vat.standard_rate' and jurisdiction = 'NG' and effective_to is null`)
      await tx.execute(sql`insert into statutory_rules
        (code, jurisdiction, value, unit, effective_from, source)
        values ('vat.standard_rate', 'NG', 10, 'percent', '2026-12-10', 'Test rule')`)
      const draft = (billDate?: string) =>
        w.client().finance.bills.draft({ purchaseOrderId: w.po.id, billDate })
      expect((await draft('2026-12-09')).vatRule).toMatchObject({ rate: '7.5000' })
      expect((await draft('2026-12-10')).vatRule).toMatchObject({
        rate: '10.0000',
        source: 'Test rule',
      })
      // Without a date it is today's, which is after the change.
      expect((await draft()).vatRule).toMatchObject({ rate: '10.0000' })
      // A date before any rule: none, so the form says so (saving is refused in the same words).
      expect((await draft('1990-01-01')).vatRule).toBeNull()
    }),
  )
})

describe('taking from deliveries (rule 5, decision 0079)', () => {
  it('shares what is left between two lines of one PO line, down to the last 0.001', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const line = (quantity: string) => ({ ...w.poBill().lines[0], quantity }) as BillLineInput
      await expect(
        bills.create(w.poBill({ lines: [line('1500'), line('500.001')] })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'over_unbilled', position: 2 },
        message: `Only 500 bags are received and not billed on ${w.po.reference}.`,
      })
      const most = await bills.create(
        w.poBill({
          invoiceTotal: '21069989.46',
          lines: [line('1500'), line('499.999')],
        }),
      )
      expect(most.lines.map((l) => l.takes.map((t) => t.quantity))).toEqual([
        ['1200.000', '300.000'],
        ['499.999'],
      ])
      const unbilled = await bills.unbilled({ purchaseOrderId: w.po.id })
      expect(unbilled.lines[0]).toMatchObject({ held: '1999.999', available: '0.001' })
      // 0.001 × ₦9,800 = ₦9.80, VAT ₦0.74 (₦0.735 rounds up).
      const rest = await bills.create(
        w.poBill({ invoiceNumber: 'INV-2', invoiceTotal: '10.54' }, { quantity: '0.001' }),
      )
      expect(rest.totals).toMatchObject({ subtotal: '9.80', vat: '0.74', total: '10.54' })
      expect((await bills.draft({ purchaseOrderId: w.po.id })).purchaseOrders).toEqual([])
    }),
  )

  it('never takes from a reversed delivery', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await w
        .client(w.org.owner)
        .projects.goods.reverse({ id: w.grn1.id, reason: 'Wrong delivery note' })
      const bills = w.client().finance.bills
      const unbilled = await bills.unbilled({ purchaseOrderId: w.po.id })
      expect(unbilled.lines[0]).toMatchObject({ received: '800.000', available: '800.000' })
      await expect(
        bills.create(w.poBill({ invoiceTotal: '8438535' }, { quantity: '801' })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'over_unbilled' } })
      const bill = await bills.create(w.poBill({ invoiceTotal: '8428000' }, { quantity: '800' }))
      expect(await w.takes(bill.id)).toEqual([{ reference: w.grn2.reference, quantity: '800.000' }])
    }),
  )

  it('frees the goods, the invoice number and the delivery when a draft is voided', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const first = await bills.create(w.poBill())
      await tx
        .update(vendorBills)
        .set({
          status: 'void',
          version: 2,
          voidedAt: new Date(),
          voidedByUserId: w.tunde.user.id,
          voidReason: 'Entered twice',
        })
        .where(eq(vendorBills.id, first.id))
      const again = await bills.create(w.poBill())
      expect(again.number).toBe('BILL-0002')
      expect(again.totals.total).toBe('21070000.00')
    }),
  )

  it('lets the delivery be reversed once its bill is void', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const made = await w.client().finance.bills.create(w.poBill())
      await tx
        .update(vendorBills)
        .set({
          status: 'void',
          version: 2,
          voidedAt: new Date(),
          voidedByUserId: w.tunde.user.id,
          voidReason: 'Entered twice',
        })
        .where(eq(vendorBills.id, made.id))
      await w
        .client(w.org.owner)
        .projects.goods.reverse({ id: w.grn1.id, reason: 'Wrong delivery note' })
      const [grn] = await tx.select().from(goodsReceipts).where(eq(goodsReceipts.id, w.grn1.id))
      expect(grn?.reversedAt).not.toBeNull()
    }),
  )
})

describe('duplicate invoice numbers (rule 3)', () => {
  it('lets another vendor use the number, and refuses an update onto a taken one', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const line = [projectLine(w)]
      await bills.create(freeBill(w, line, { invoiceNumber: 'INV.001' }))
      const other = await bills.create(
        freeBill(w, [projectLine(w, { noVatReason: 'Exempt supply' })], {
          invoiceNumber: 'INV.001',
          vendorId: w.bua.id,
        }),
      )
      expect(other.number).toBe('BILL-0002')
      const second = await bills.create(freeBill(w, line, { invoiceNumber: 'INV-002' }))
      const { entityId: _e, ...fields } = freeBill(w, line, { invoiceNumber: 'inv 001' })
      await expect(bills.update({ ...fields, id: second.id, version: 1 })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'invoice_exists' },
      })
      // Its own number, retyped, is not a duplicate of itself.
      const { entityId: _f, ...own } = freeBill(w, line, { invoiceNumber: 'inv 002' })
      await expect(bills.update({ ...own, id: second.id, version: 1 })).resolves.toMatchObject({
        version: 2,
      })
    }),
  )

  // Copying a number out of a PDF often brings a no-break space with it.
  it('refuses the same invoice typed again when the first copy held a no-break space', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const line = [projectLine(w)]
      await bills.create(freeBill(w, line, { invoiceNumber: 'AO\u00a055821' }))
      await expect(
        bills.create(freeBill(w, line, { invoiceNumber: 'AO 55821' })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'invoice_exists' } })
    }),
  )
})

describe('account lines (rule 6): the allow-list, account by account', () => {
  const SUBTYPES = ['prepayment', 'land_held', 'property_under_development', 'fixed_asset']

  it(
    'takes exactly the live, non-control expense and asset accounts, service and guard alike',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await billsWorld(tx)
        const chart = await tx.execute<{
          id: string
          code: string
          class: string
          subtype: string
          control: boolean
        }>(sql`select a.id, a.code, a.class::text as class, a.subtype::text as subtype,
          a.is_control as control
        from ledger_accounts a join ledger_account_companies c
          on c.organization_id = a.organization_id and c.account_id = a.id
        where a.organization_id = ${w.org.id} and c.entity_id = ${w.victoria.id}
          and c.switched_off_at is null and a.archived_at is null order by a.code`)
        expect(chart.rows.length).toBeGreaterThan(40)
        const line = (accountId: string): BillLineInput => ({
          kind: 'account',
          accountId,
          projectId: w.project.id,
          description: 'Allow-list probe',
          amount: '1000',
          vat: 'none',
          whtCategory: 'other_services',
        })
        const probe = await w
          .client()
          .finance.bills.create(freeBill(w, [projectLine(w)], { invoiceNumber: 'PROBE' }))
        const bySvc: string[] = []
        const byDb: string[] = []
        const expected: string[] = []
        // 1690 Accumulated depreciation is a fixed asset account but a contra one: the
        // `accumulated_depreciation` role keeps every bill line off it.
        const contra = await tx.execute<{ code: string }>(sql`select a.code
          from ledger_posting_roles r join ledger_accounts a
            on a.organization_id = r.organization_id and a.id = r.account_id
          where r.organization_id = ${w.org.id} and r.role = 'accumulated_depreciation'`)
        expect(contra.rows).toEqual([{ code: '1690' }])
        for (const [i, a] of chart.rows.entries()) {
          if (
            !a.control &&
            a.code !== '1690' &&
            (a.class === 'expense' || SUBTYPES.includes(a.subtype))
          ) {
            expected.push(a.code)
          }
          const ok = await create(w, freeBill(w, [line(a.id)], { invoiceNumber: `AL-${i}` })).then(
            () => true,
            (e: { data?: { reason?: string } }) => {
              expect(e.data?.reason, a.code).toBe('account_not_allowed')
              return false
            },
          )
          if (ok) bySvc.push(a.code)
          const raw = await tx
            .transaction((sp) =>
              sp
                .update(vendorBillLines)
                .set({ kind: 'account', costRole: null, phaseId: null, accountId: a.id })
                .where(eq(vendorBillLines.billId, probe.id)),
            )
            .then(() => null)
            .catch((e: unknown) => e)
          if (raw === null) byDb.push(a.code)
          else expect(isGuardViolation(raw, 'vendor_bill_lines_check'), a.code).toBe(true)
        }
        expect(bySvc).toEqual(expected)
        expect(byDb).toEqual(expected)
      }),
  )

  it('refuses an archived account and one switched off in the company', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const account = async (code: string) =>
        ({
          kind: 'account',
          accountId: await w.accountId(code),
          description: 'Office',
          amount: '1000',
          vat: 'none',
          whtCategory: 'other_services',
        }) as BillLineInput
      const vehicles = await account('1630')
      const furniture = await account('1640')
      await tx
        .update(ledgerAccounts)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(eq(ledgerAccounts.id, await w.accountId('1630')))
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = ${await w.accountId('1640')}`)
      for (const line of [vehicles, furniture]) {
        await expect(w.client().finance.bills.create(freeBill(w, [line]))).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'account_not_allowed' },
        })
      }
    }),
  )
})

describe('nothing from another organization or company reaches a bill', () => {
  it('refuses a foreign vendor, project, phase, account and invoice file, writing nothing', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const other = await createOrganization(tx)
      const theirVendor = await createVendor(tx, other, { name: 'Their Vendor Ltd' })
      const theirProject = await createProject(tx, other)
      const theirFile = await createReadyFile(tx, other, {
        uploadedBy: other.owner,
        storage: w.storage,
        purpose: 'vendor_invoice',
      })
      const parkview = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Court',
      })
      const attempts: [string, BillInput, string][] = [
        ['vendor', freeBill(w, [projectLine(w)], { vendorId: theirVendor.id }), 'NOT_FOUND'],
        [
          'company',
          freeBill(w, [projectLine(w)], { entityId: theirProject.entityId }),
          'NOT_FOUND',
        ],
        [
          'their project',
          freeBill(w, [
            projectLine(w, {
              projectId: theirProject.id,
              phaseId: theirProject.phaseOf('superstructure').id,
            }),
          ]),
          'BAD_REQUEST',
        ],
        [
          'another company’s project',
          freeBill(w, [
            projectLine(w, {
              projectId: parkview.id,
              phaseId: parkview.phaseOf('superstructure').id,
            }),
          ]),
          'BAD_REQUEST',
        ],
        [
          'a phase of another project',
          freeBill(w, [projectLine(w, { phaseId: parkview.phaseOf('superstructure').id })]),
          'BAD_REQUEST',
        ],
        [
          'their file',
          freeBill(w, [projectLine(w)], { invoiceFileId: theirFile.id }),
          'BAD_REQUEST',
        ],
      ]
      for (const [name, input, code] of attempts) {
        await expect(bills.create(input), name).rejects.toMatchObject({ code })
      }
      expect(await billCount(tx, w.org.id)).toBe(0)
    }),
  )

  it('attaches only the caller’s own unused vendor invoice', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const colleague = await createMember(tx, w.org, { role: 'finance', name: 'Grace Eze' })
      const theirs = await w.invoiceFile(colleague.user)
      const wrong = await createReadyFile(tx, w.org, {
        uploadedBy: w.tunde.user,
        storage: w.storage,
      })
      const line = [projectLine(w)]
      for (const file of [theirs, wrong]) {
        await expect(
          bills.create(freeBill(w, line, { invoiceFileId: file.id })),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      }
      const mine = await w.invoiceFile()
      await bills.create(freeBill(w, line, { invoiceFileId: mine.id }))
      await expect(
        bills.create(freeBill(w, line, { invoiceNumber: 'AO-2', invoiceFileId: mine.id })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      expect(await billCount(tx, w.org.id)).toBe(1)
    }),
  )

  it('keeps a company-limited member to their companies in lists and filters', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await w.client().finance.bills.create(w.poBill())
      const inVg = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const bills = w.client(inVg.user).finance.bills
      expect((await bills.list({ chip: 'all' })).total).toBe(1)
      expect((await bills.list({ chip: 'all', entityId: w.victoria.id })).total).toBe(1)
      expect((await bills.list({ chip: 'all', entityId: w.parkview.id })).total).toBe(0)
      await expect(
        bills.create(freeBill(w, [projectLine(w)], { entityId: w.parkview.id })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(bills.draft({ entityId: w.parkview.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }),
  )
})

describe('dates (rule 2, decision 0080), on the Lagos clock', () => {
  it('books on Lagos today from 00:00 Lagos, and not a day later', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      // 23:30 UTC on 28 Dec is 00:30 on 29 Dec in Lagos.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T23:30:00Z') })
      const bills = w.client().finance.bills
      const on = (day: string, invoiceNumber: string) =>
        freeBill(w, [projectLine(w)], {
          invoiceNumber,
          invoiceDate: day,
          billDate: day,
          dueDate: day,
        })
      await expect(bills.create(on('2026-12-29', 'T-1'))).resolves.toMatchObject({
        dueWords: 'Due today',
        overdue: false,
      })
      await expect(bills.create(on('2026-12-30', 'T-2'))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'date_in_future' },
      })
    }),
  )

  it('books after the start day, keeping an invoice date from a locked month', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const line = [projectLine(w)]
      await expect(
        bills.create(freeBill(w, line, { invoiceDate: '2026-11-30', billDate: '2026-11-30' })),
      ).rejects.toMatchObject({ data: { reason: 'books_before_start' } })
      // 2 Jan 2027 in Lagos, with December locked. Through the service: the test's session
      // was made on the real clock.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T09:00:00Z') })
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await expect(
        create(w, freeBill(w, line, { invoiceDate: '2026-12-28', billDate: '2026-12-31' })),
      ).rejects.toMatchObject({ data: { reason: 'books_locked' } })
      const bill = await create(
        w,
        freeBill(w, line, {
          invoiceDate: '2026-12-28',
          billDate: '2027-01-01',
          dueDate: '2026-12-28',
        }),
      )
      expect(bill).toMatchObject({ invoiceDate: '2026-12-28', billDate: '2027-01-01' })
    }),
  )
})

describe('bills.update on a bill that can’t change', () => {
  it('refuses a new vendor, and a void bill, leaving it untouched', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const bills = w.client().finance.bills
      const made = await bills.create(freeBill(w, [projectLine(w)]))
      const { entityId: _e, ...fields } = freeBill(w, [projectLine(w)])
      await expect(
        bills.update({ ...fields, vendorId: w.bua.id, id: made.id, version: 1 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await tx
        .update(vendorBills)
        .set({
          status: 'void',
          version: 2,
          voidedAt: new Date(),
          voidedByUserId: w.tunde.user.id,
          voidReason: 'Entered twice',
        })
        .where(eq(vendorBills.id, made.id))
      await expect(bills.update({ ...fields, id: made.id, version: 2 })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'bill_void' },
      })
      const [row] = await tx.select().from(vendorBills).where(eq(vendorBills.id, made.id))
      expect(row?.version).toBe(2)
    }),
  )

  it('refuses an archived project on a new line', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const gone = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Old Court',
        archived: true,
      })
      await tx
        .update(projects)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(sql`${projects.id} = ${gone.id} and ${projects.archivedAt} is null`)
      await expect(
        w.client().finance.bills.create(
          freeBill(w, [
            projectLine(w, {
              projectId: gone.id,
              phaseId: gone.phaseOf('superstructure').id,
            }),
          ]),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }),
  )
})
