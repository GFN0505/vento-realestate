import { CSV_BOM } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { cr, dr, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, setStage } from '@/test/factories'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import { askReversal } from '../bills/bills-reversal.test-world'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { exportSchedule } from './schedule-export'
import {
  ADE_TAX_ID,
  accountBill,
  NRS_REF,
  nrsKey,
  ogunKey,
  REMIT_ON,
  remitAs,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Taxes' views (Finance slice 10 plan §9, PR 3): the schedule export, Taxes due next on the
// overview, Finance Home's WHT to remit, and the two close checklist items. The world pays on
// 20 Dec 2026 (books from 30 Nov); due dates are 0115's unverified rows (21st NRS, 30th state).
// Every "today" here is passed to the service, never read from the clock, and every day is
// worked out from the period, so the tests mean the same on any day they run.

const T = { timeout: 120_000 }
const DEC_END = '2026-12-31'
const JAN_END = '2027-01-31'
const NRS_DUE = '2027-01-21'
const OGUN_DUE = '2027-01-30'

async function csvOf(file: File) {
  // File.text() drops a byte-order mark; read the bytes to see Excel's UTF-8 mark is there.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer())
  expect(text.startsWith(CSV_BOM)).toBe(true)
  return text.slice(CSV_BOM.length).trimEnd().split('\r\n')
}

async function accountOf(tx: DbOrTx, orgId: string, code: string) {
  const r = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${orgId} and code = ${code}`)
  const id = r.rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

const checklist = async (w: TaxesWorld, through: string) =>
  closeChecklistOf(await w.ctx(w.org.owner), { entityId: w.victoria.id, through })

const itemOf = (list: Awaited<ReturnType<typeof checklist>>, key: string) =>
  list.items.find((i) => i.key === key)

describe('the WHT schedule export', () => {
  it('writes one row per WHT line with plain numbers under the header block', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const file = await exportSchedule(await w.ctx(), nrsKey(w), '2027-01-05')
      expect(file.name).toBe('wht-schedule-nrs-2026-12.csv')
      expect(file.type).toBe('text/csv;charset=utf-8')
      const lines = await csvOf(file)
      expect(lines.slice(0, 7)).toEqual([
        '"Company","Victoria Gardens Dev. Ltd"',
        expect.stringMatching(/^"Company TIN",/),
        '"Authority","NRS"',
        '"Period","December 2026"',
        '"Generated","2027-01-05"',
        '',
        '"Vendor","Vendor TIN","Payment date","Bill","Invoice","Category","Base","Rate %","WHT","Remitted on","Reference","Credit note"',
      ])
      const rows = lines.slice(7)
      expect(rows).toHaveLength(2)
      expect(rows.join('\n')).toContain(
        '"BUA Distributors Ltd","20417765-0001","2026-12-20","BILL-0001"',
      )
      expect(rows.join('\n')).toContain(
        '"Lagos Roofing Co.","31298845-0001","2026-12-20","BILL-0002","LRC-2026-118","Building construction",25000000.00,2.00,500000.00,"","",""',
      )
      expect(rows.join('\n')).not.toContain('₦')
    }),
  )

  it('shows a person’s TIN as its last four and the remittance once remitted', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const ogun = (await csvOf(await exportSchedule(await w.ctx(), ogunKey(w), REMIT_ON))).join(
        '\n',
      )
      expect(ogun).toContain('"Ade Okafor","••••4821"')
      expect(ogun).not.toContain(ADE_TAX_ID)
      expect(ogun).not.toContain(ADE_TAX_ID.replaceAll('-', ''))
      await remitAs(tx, w, remitIn(w))
      const nrs = await csvOf(await exportSchedule(await w.ctx(), nrsKey(w), REMIT_ON))
      expect(nrs.slice(7).every((r) => r.includes(`"${REMIT_ON}","${NRS_REF}","WHT-CN-000`))).toBe(
        true,
      )
    }),
  )

  it('is audited with the period and the row count, never an amount', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await w.client().finance.taxes.exportSchedule(nrsKey(w))
      const audit = await tx.execute<{ metadata: Record<string, unknown>; label: string }>(sql`
        select metadata, target_label as label from audit_events
        where organization_id = ${w.org.id} and action = 'finance.wht.schedule_exported'`)
      expect(audit.rows).toEqual([
        {
          label: 'Victoria Gardens Dev. Ltd',
          metadata: { count: 2, month: '2026-12', authority: 'nrs', state: null },
        },
      ])
      expect(JSON.stringify(audit.rows)).not.toMatch(/392000|500000|20417765/)
    }),
  )

  it('refuses more than 50,000 lines with the count, and a company out of scope', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      // 50,000 more lines on BUA's payment, typed straight in with the guards off.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        insert into bill_payment_wht (organization_id, entity_id, payment_id, bill_id,
          bill_line_id, position, category, rule_id, rate, multiplier, line_amount, base, amount,
          authority, authority_state)
        select w.organization_id, w.entity_id, w.payment_id, w.bill_id, gen_random_uuid(),
          (g % 30000)::smallint, w.category, w.rule_id, w.rate, w.multiplier, 1, 1, 0.02,
          w.authority, w.authority_state
        from bill_payment_wht w, generate_series(1, 50000) g
        where w.organization_id = ${w.org.id} and w.payment_id = ${w.buaPayment} and w.amount > 0`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(exportSchedule(await w.ctx(), nrsKey(w), REMIT_ON)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'too_many_lines' },
        message: expect.stringContaining('50,002'),
      })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      await expect(
        exportSchedule(await w.ctx(kemi.user), nrsKey(w), REMIT_ON),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )
})

describe('Taxes due next', () => {
  it('names the next due period and what else is left, per company', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const today = '2027-01-10'
      const all = await financeOverview(await w.ctx(), {}, today)
      expect(all.taxesDue).toEqual({
        next: {
          entityId: w.victoria.id,
          month: '2026-12',
          authority: 'nrs',
          state: null,
          authorityLabel: 'NRS',
          amountNgn: '892000.00',
          dueOn: NRS_DUE,
          overdue: false,
        },
        overdueNgn: '0.00',
        overdueCount: 0,
        moreNgn: '40000.00',
        lastRemittedOn: null,
        perCompany: [
          {
            entityId: w.victoria.id,
            name: 'Victoria Gardens Dev. Ltd',
            leftNgn: '932000.00',
            nextDueOn: NRS_DUE,
          },
        ],
      })
      const one = await financeOverview(await w.ctx(), { entityId: w.victoria.id }, today)
      expect(one.taxesDue).toMatchObject({ moreNgn: '40000.00', perCompany: [] })
      // Parkview hasn't started its books: nothing posts there, so the tile is left out.
      const other = await financeOverview(await w.ctx(), { entityId: w.parkview.id }, today)
      expect(other.taxesDue).toBeUndefined()
    }),
  )

  it('puts an overdue period first, and says nothing is left once remitted', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      // After the NRS's day: the NRS period is overdue; Ogun's, due on the 30th, is not yet.
      const late = await financeOverview(await w.ctx(), {}, '2027-01-25')
      expect(late.taxesDue).toMatchObject({
        next: { authority: 'nrs', overdue: true, amountNgn: '892000.00' },
        overdueNgn: '892000.00',
        overdueCount: 1,
        moreNgn: '40000.00',
      })
      await remitAs(tx, w, remitIn(w))
      const after = await financeOverview(await w.ctx(), {}, '2027-01-25')
      expect(after.taxesDue).toMatchObject({
        next: { authority: 'state', state: 'Ogun', dueOn: OGUN_DUE, overdue: false },
        moreNgn: '0.00',
        lastRemittedOn: REMIT_ON,
      })
    }),
  )

  it('finds a period older than the last three payment months', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      // A payment four months on: December is outside the three newest months, so the months
      // are grouped over all of them, and December still shows.
      const later = '2027-04-20'
      const bill = await accountBill(tx, w, {
        number: 'LRC-2027-004',
        total: '1000000.00',
        vendorId: w.roofing.id,
      })
      await payAs(tx, w, await payInput(w, bill, '1000000.00', { paidOn: later }), later)
      const tile = (await financeOverview(await w.ctx(), {}, '2027-04-25')).taxesDue
      expect(tile).toMatchObject({
        next: { month: '2026-12', overdue: true, amountNgn: '892000.00' },
        overdueCount: 1,
        moreNgn: '20000.00',
      })
    }),
  )

  it('is left out without Taxes, without the ledger and for a member limited to projects', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      expect(
        (await financeOverview(await w.ctx(site.user), {}, '2027-01-10')).taxesDue,
      ).toBeUndefined()
      await setStage(tx, 'finance.tax', 'off')
      expect((await financeOverview(await w.ctx(), {}, '2027-01-10')).taxesDue).toBeUndefined()
      await setStage(tx, 'finance.tax', 'internal')
      await setStage(tx, 'finance.ledger', 'off')
      expect((await financeOverview(await w.ctx(), {}, '2027-01-10')).taxesDue).toBeUndefined()
    }),
  )
})

describe('Finance Home’s WHT to remit', () => {
  it('lists periods due within 7 days or overdue, by due date', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      // Five days before the NRS's day: the NRS is listed; Ogun's, 14 days off, isn't yet.
      const soon = await financeHome(await w.ctx(), {}, '2027-01-16')
      expect(soon.whtDue).toEqual([
        {
          key: nrsKey(w),
          label: 'Remit December WHT · ₦892,000.00 to the NRS',
          companyName: 'Victoria Gardens Dev. Ltd',
          amount: '892000.00',
          dueOn: NRS_DUE,
          dueWords: 'Due 21 Jan 2027',
          overdue: false,
        },
      ])
      expect(soon.whtDueMore).toBe(0)
      const late = await financeHome(await w.ctx(), {}, '2027-01-25')
      expect(late.whtDue?.map((r) => [r.key.authority, r.dueWords, r.overdue])).toEqual([
        ['nrs', '4 days overdue', true],
        ['state', 'Due 30 Jan 2027', false],
      ])
      const early = await financeHome(await w.ctx(), {}, '2027-01-02')
      expect(early.whtDue).toEqual([])
    }),
  )

  it(
    'is absent without Finance create, with a project, for project-limited members and without Taxes',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await taxesWorld(tx)
        const day = '2027-01-16'
        const viewer = await createMember(tx, w.org, { role: 'viewer' })
        const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
        expect((await financeHome(await w.ctx(viewer.user), {}, day)).whtDue).toBeUndefined()
        expect((await financeHome(await w.ctx(site.user), {}, day)).whtDue).toBeUndefined()
        expect(
          (await financeHome(await w.ctx(), { projectId: w.project.id }, day)).whtDue,
        ).toBeUndefined()
        expect((await financeHome(await w.ctx(), {}, day)).whtDue).toHaveLength(1)
        await setStage(tx, 'finance.tax', 'off')
        expect((await financeHome(await w.ctx(), {}, day)).whtDue).toBeUndefined()
      }),
  )
})

describe('the close checklist’s WHT items', () => {
  it('are done for December with its own figures, placed in the spec’s order', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const list = await checklist(w, DEC_END)
      const keys = list.items.map((i) => i.key)
      expect(keys.indexOf('wht_to_remit')).toBe(keys.indexOf('goods_unbilled') + 1)
      expect(keys.indexOf('wht_payable')).toBe(keys.indexOf('trade_payables') + 1)
      expect(itemOf(list, 'wht_to_remit')).toMatchObject({
        state: 'done',
        title: 'WHT ready to remit',
        detail: `₦892,000.00 to the NRS by 21 Jan 2027 · ₦40,000.00 to the Ogun State IRS by 30 Jan 2027`,
        link: { kind: 'taxes', entityId: w.victoria.id, month: '2026-12' },
      })
      expect(itemOf(list, 'wht_payable')).toMatchObject({
        state: 'done',
        detail: 'WHT payable agrees with payments and remittances.',
      })
    }),
  )

  it('opens WHT ready to remit for a period past its due day with WHT left', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const before = itemOf(await checklist(w, JAN_END), 'wht_to_remit')
      expect(before).toMatchObject({
        state: 'open',
        title: 'WHT overdue',
        detail: '₦892,000.00 not remitted by its due date',
        amount: '892000.00',
        rows: [
          {
            label: 'December 2026 · NRS · due 21 Jan 2027',
            amount: '892000.00',
            subscriptionId: null,
          },
        ],
        link: { kind: 'taxes', month: '2026-12' },
      })
      await remitAs(tx, w, remitIn(w))
      const list = await checklist(w, JAN_END)
      expect(itemOf(list, 'wht_to_remit')).toMatchObject({ state: 'done', count: 0 })
      expect(itemOf(list, 'wht_payable')).toMatchObject({ state: 'done' })
    }),
  )

  it('opens WHT ready to remit while a payment reversal waits', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await askReversal(w, w.buaPayment)
      expect(itemOf(await checklist(w, DEC_END), 'wht_to_remit')).toMatchObject({
        state: 'open',
        detail: '1 payment reversal with WHT waiting for approval in December 2026',
      })
    }),
  )

  it(
    'opens WHT payable for a journal typed onto 2310 for BUA, never for an opening balance',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await taxesWorld(tx)
        const nrs = await accountOf(tx, w.org.id, '2310')
        const equity = await accountOf(tx, w.org.id, '3100')
        // On the start date, as opening balances are: outside the movement.
        await writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          entryDate: '2026-11-30',
          sourceType: 'opening_balance',
          lines: [dr(equity, '75000.00'), cr(nrs, '75000.00', { contactId: w.vendor.id })],
        })
        expect(itemOf(await checklist(w, DEC_END), 'wht_payable')).toMatchObject({ state: 'done' })
        await writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          entryDate: '2026-12-22',
          lines: [dr(nrs, '392000.00', { contactId: w.vendor.id }), cr(equity, '392000.00')],
        })
        expect(itemOf(await checklist(w, DEC_END), 'wht_payable')).toMatchObject({
          state: 'open',
          detail: '1 vendor differs from payments and remittances · ₦392,000.00',
          rows: [{ label: 'BUA Distributors Ltd', amount: '-392000.00', subscriptionId: null }],
          link: { kind: 'account_ledger', accountCode: '2310', from: '2026-12-01', to: DEC_END },
        })
      }),
  )

  it('takes no remittance dated after the span off what December owes', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      const list = await checklist(w, DEC_END)
      expect(itemOf(list, 'wht_payable')).toMatchObject({ state: 'done' })
      expect(itemOf(list, 'wht_to_remit')).toMatchObject({
        state: 'done',
        detail: '₦892,000.00 to the NRS by 21 Jan 2027',
      })
    }),
  )

  it('are left out without Taxes', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await setStage(tx, 'finance.tax', 'off')
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const list = await closeChecklistOf(ctx, { entityId: w.victoria.id, through: DEC_END })
      expect(list.items.map((i) => i.key)).not.toContain('wht_to_remit')
      expect(list.items.map((i) => i.key)).not.toContain('wht_payable')
    }),
  )
})
