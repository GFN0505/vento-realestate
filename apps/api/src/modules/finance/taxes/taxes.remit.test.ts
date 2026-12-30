import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { approveAs } from '../bills/bills.approve.test-world'
import { auditActions } from '../bills/bills.edges.test-world'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import {
  ADE_TAX_ID,
  accountBill,
  creditNotes,
  DEC,
  NRS_REF,
  nrsKey,
  ogunKey,
  REMIT_ON,
  remitAs,
  remitIn,
  remittanceEntry,
  taxesWorld,
} from './taxes.test-world'

// Remitting WHT (Finance slice 10 plan §1, §2, §11): December's ₦892,000.00 to the NRS in one
// remittance over BUA's and Lagos Roofing's payments, its entry, its two credit notes, the
// month after, and the repeat of the key. Ade's ₦40,000.00 goes to Ogun on its own. Due dates
// are 0115's unverified rows (21st NRS, 30th state).

const T = { timeout: 120_000 }

describe('the Taxes month before a remittance', () => {
  it('shows December’s NRS and Ogun periods with what is left and when it is due', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const month = await w.client().finance.taxes.month({ entityId: w.victoria.id })
      expect(month.month).toBe(DEC)
      const [company] = month.companies
      expect(company?.periods).toEqual([
        expect.objectContaining({
          key: nrsKey(w),
          authorityLabel: 'NRS',
          withheld: '892000.00',
          remitted: '0.00',
          left: '892000.00',
          paymentCount: 2,
          leftCount: 2,
          vendors: 2,
          dueOn: '2027-01-21',
        }),
        expect.objectContaining({
          key: ogunKey(w),
          authorityLabel: 'Ogun State IRS',
          left: '40000.00',
          leftCount: 1,
          dueOn: '2027-01-30',
        }),
      ])
      expect(month.verified).toBe(false)
    }),
  )

  it('lists the period’s payments with a person’s TIN as its last four only', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const page = await w.client().finance.taxes.payments({ ...ogunKey(w), page: 1, pageSize: 25 })
      expect(page.total).toBe(1)
      expect(page.items[0]?.vendor).toMatchObject({ name: 'Ade Okafor', tin: '••••4821' })
      expect(JSON.stringify(page)).not.toContain(ADE_TAX_ID)
      const nrs = await w.client().finance.taxes.payments({ ...nrsKey(w), page: 1, pageSize: 25 })
      expect(nrs.items.map((p) => [p.vendor.name, p.vendor.tin])).toEqual(
        expect.arrayContaining([
          ['BUA Distributors Ltd', '20417765-0001'],
          ['Lagos Roofing Co.', '31298845-0001'],
        ]),
      )
    }),
  )

  it('remitStart offers ₦892,000.00 over two payments from Wema', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const start = await w.client().finance.taxes.remitStart({ ...nrsKey(w), paidOn: REMIT_ON })
      expect(start).toMatchObject({
        authorityLabel: 'NRS',
        amount: '892000.00',
        count: 2,
        vendors: 2,
        dueOn: '2027-01-21',
        firstDay: '2026-12-01',
        blocked: null,
      })
      expect(start.accounts).toEqual([expect.objectContaining({ id: w.wema })])
    }),
  )
})

describe('recording December’s NRS remittance', () => {
  it('posts one balanced entry, issues two credit notes and says so', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const out = await remitAs(tx, w, remitIn(w))
      expect(out).toMatchObject({
        notice: 'December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready',
        creditNotes: 2,
      })
      const lines = await remittanceEntry(tx, w.org.id, out.remittanceId)
      expect(lines.map((l) => [l.code, l.debit, l.credit, l.contact])).toEqual([
        ['2310', '392000.00', '0.00', w.bua.id],
        ['2310', '500000.00', '0.00', w.roofing.id],
        [expect.stringMatching(/-/), '0.00', '892000.00', null],
      ])
      expect(lines[0]).toMatchObject({
        entry_date: REMIT_ON,
        entity_id: w.victoria.id,
        memo: 'WHT December 2026',
        description: `WHT remittance · December 2026 · NRS · ref ${NRS_REF}`,
      })
      expect(lines[2]).toMatchObject({ bank: w.wema, memo: NRS_REF })
      // 2310 nets to nil per vendor: kept back on paying, paid over now.
      const owed = await tx.execute<{ contact: string; net: string }>(sql`
        select l.contact_id as contact, sum(l.credit - l.debit)::text as net
        from journal_lines l join ledger_accounts a on a.id = l.account_id
        where l.organization_id = ${w.org.id} and a.code = '2310'
        group by l.contact_id`)
      expect(owed.rows.map((r) => r.net)).toEqual(['0.00', '0.00'])

      const notes = await creditNotes(tx, w.org.id, out.remittanceId)
      expect(notes.map((n) => [n.number, n.vendor_id, n.email_status])).toEqual([
        [1, w.bua.id, 'not_sent'],
        [2, w.roofing.id, 'not_sent'],
      ])
      expect(notes[0]?.snapshot).toMatchObject({
        authority: { kind: 'nrs', label: 'NRS' },
        remittedOn: REMIT_ON,
        reference: NRS_REF,
        number: 'WHT-CN-0001',
        totalWht: '392000.00',
        vendor: { name: 'BUA Distributors Ltd', tin: '20417765-0001' },
      })
      expect(await auditActions(tx, w.org.id, out.remittanceId)).toEqual(
        expect.arrayContaining(['finance.wht.remitted', 'finance.wht_credit_note.issued']),
      )

      const month = await w.client().finance.taxes.month({ entityId: w.victoria.id, month: DEC })
      expect(month.companies[0]?.periods[0]).toMatchObject({
        remitted: '892000.00',
        left: '0.00',
        leftCount: 0,
        state: 'remitted',
      })
      expect(month.companies[0]?.periods[0]?.remittances).toEqual([
        expect.objectContaining({
          id: out.remittanceId,
          paidOn: REMIT_ON,
          reference: NRS_REF,
          amount: '892000.00',
          paymentCount: 2,
          reversal: null,
          reversalEnded: null,
          creditNotes: expect.objectContaining({
            count: 2,
            noEmailVendors: 0,
            first: 'WHT-CN-0001',
            last: 'WHT-CN-0002',
          }),
        }),
      ])
    }),
  )

  it('the same key again returns the same words and writes nothing more', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const input = remitIn(w)
      const first = await remitAs(tx, w, input)
      const again = await remitAs(tx, w, input)
      expect(again).toEqual(first)
      const count = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from wht_remittances where organization_id = ${w.org.id}`)
      expect(count.rows[0]?.n).toBe(1)
      await expect(remitAs(tx, w, { ...input, paidOn: '2027-01-14' })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'request_key_reused' },
      })
    }),
  )

  it(
    'the bill page shows the remittance and the credit note; the payment can’t be reversed',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await taxesWorld(tx)
        const out = await remitAs(tx, w, remitIn(w))
        const bill = await w.client().finance.bills.get({ id: w.billId })
        const paid = bill.payments.find((p) => p.id === w.buaPayment)
        expect(paid?.remittance).toEqual({
          id: out.remittanceId,
          paidOn: REMIT_ON,
          reference: NRS_REF,
          authorityLabel: 'NRS',
          creditNote: { id: expect.any(String), number: 'WHT-CN-0001' },
        })
        expect(paid?.dueOn).toBeNull()
        const row = await w.billRow(w.billId)
        await expect(
          w.client().finance.bills.reversePayment({
            paymentId: w.buaPayment,
            billVersion: row.version,
            reason: 'Paid against the wrong bill.',
          }),
        ).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'wht_remitted' },
          message: expect.stringContaining('WHT-CN-0001'),
        })
      }),
  )

  it('before a remittance the bill page names the due date', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const bill = await w.client().finance.bills.get({ id: w.billId })
      expect(bill.payments[0]).toMatchObject({ remittance: null, dueOn: '2027-01-21' })
    }),
  )
})

describe('a person’s WHT to their state', () => {
  it('is remitted on its own, to Ogun, with the TIN as its last four on the credit note', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const out = await remitAs(
        tx,
        w,
        remitIn(w, {
          ...ogunKey(w),
          reference: 'OGIRS-2027-0091',
          expectedAmount: '40000.00',
          expectedCount: 1,
        }),
      )
      expect(out.notice).toBe(
        'December WHT to the Ogun State IRS recorded · ₦40,000.00 · 1 credit note ready',
      )
      const lines = await remittanceEntry(tx, w.org.id, out.remittanceId)
      expect(lines.map((l) => [l.code, l.debit, l.credit, l.memo])).toEqual([
        ['2315', '40000.00', '0.00', 'WHT December 2026 · Ogun'],
        [expect.stringMatching(/-/), '0.00', '40000.00', 'OGIRS-2027-0091'],
      ])
      const [note] = await creditNotes(tx, w.org.id, out.remittanceId)
      expect(JSON.stringify(note?.snapshot)).toContain('••••4821')
      expect(JSON.stringify(note?.snapshot)).not.toContain(ADE_TAX_ID)
      // The NRS period is untouched.
      const start = await w.client().finance.taxes.remitStart({ ...nrsKey(w), paidOn: REMIT_ON })
      expect(start).toMatchObject({ amount: '892000.00', count: 2 })
    }),
  )
})

describe('what a remittance covers', () => {
  it('covers only payments paid on or before its day; a later one is left for the next', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const later = await accountBill(tx, w, {
        number: 'LRC-2026-131',
        total: '1000000.00',
        vendorId: w.roofing.id,
      })
      await payAs(
        tx,
        w,
        await payInput(w, later, '1000000.00', { paidOn: '2026-12-28' }),
        '2026-12-28',
      )
      const start = await w
        .client()
        .finance.taxes.remitStart({ ...nrsKey(w), paidOn: '2026-12-22' })
      expect(start).toMatchObject({ amount: '892000.00', count: 2 })
      const out = await remitAs(tx, w, remitIn(w, { paidOn: '2026-12-22' }), '2026-12-29')
      expect(out.creditNotes).toBe(2)
      await expect(
        remitAs(tx, w, remitIn(w, { paidOn: '2026-12-23' }), '2026-12-29'),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'nothing_to_remit' } })
      const rest = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '20000.00', expectedCount: 1 }),
      )
      expect(rest.notice).toBe(
        'December WHT to the NRS recorded · ₦20,000.00 · 1 credit note ready',
      )
      const notes = await creditNotes(tx, w.org.id, rest.remittanceId)
      expect(notes.map((n) => n.number)).toEqual([3])
      const month = await w.client().finance.taxes.month({ entityId: w.victoria.id, month: DEC })
      expect(month.companies[0]?.periods[0]).toMatchObject({
        withheld: '912000.00',
        remitted: '912000.00',
        left: '0.00',
      })
      expect(month.companies[0]?.periods[0]?.remittances).toHaveLength(2)
    }),
  )

  it('refuses a day after today or before the period', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await expect(
        remitAs(tx, w, remitIn(w, { paidOn: '2027-01-16' }), REMIT_ON),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'date_in_future' } })
      await expect(
        remitAs(tx, w, remitIn(w, { paidOn: '2026-11-30' }), REMIT_ON),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'before_period' } })
    }),
  )

  it('refuses a locked day and another company’s account', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await expect(
        remitAs(tx, w, remitIn(w, { collectionAccountId: w.access })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings set locked_through = '2027-01-31'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(remitAs(tx, w, remitIn(w))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      const start = await w.client().finance.taxes.remitStart({ ...nrsKey(w), paidOn: REMIT_ON })
      expect(start.blocked).not.toBeNull()
    }),
  )

  it('a remittance whose payments changed since the sheet read is stale', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await expect(
        remitAs(tx, w, remitIn(w, { expectedAmount: '392000.00', expectedCount: 1 })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
    }),
  )

  it('never covers a reversed payment', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const row = await w.billRow(w.roofBill)
      const asked = await w.client().finance.bills.reversePayment({
        paymentId: w.roofPayment,
        billVersion: row.version,
        reason: 'Paid against the wrong bill.',
      })
      const requestId = asked.bill.payments.find((p) => p.id === w.roofPayment)?.reversal?.requestId
      expect(requestId).toBeTruthy()
      // While it waits, remitting refuses and names the request.
      await expect(remitAs(tx, w, remitIn(w))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reversal_waiting', requestId },
      })
      await approveAs(await w.ctx(w.org.owner), requestId as string)
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '392000.00', expectedCount: 1 }),
      )
      expect(out.creditNotes).toBe(1)
    }),
  )
})

describe('a company’s TIN, as the payment froze it', () => {
  it('shows ••••0001 once the TIN on file is removed, never No TIN', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await tx.execute(sql`update contacts set tin = null
        where organization_id = ${w.org.id} and id = ${w.bua.id}`)
      const page = await w.client().finance.taxes.payments({ ...nrsKey(w), page: 1, pageSize: 25 })
      const bua = page.items.find((p) => p.paymentId === w.buaPayment)
      expect(bua?.vendor.tin).toBe('••••0001')
      const out = await remitAs(tx, w, remitIn(w))
      const [note] = await creditNotes(tx, w.org.id, out.remittanceId)
      expect(note?.snapshot).toMatchObject({
        vendor: { name: 'BUA Distributors Ltd', tin: '••••0001' },
      })
    }),
  )
})

describe('archiving a company with WHT to remit', () => {
  it('is refused, naming what is left and pointing to Taxes', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const archive = () => w.client(w.org.owner).entities.archive({ id: w.victoria.id })
      await expect(archive()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'wht_unremitted' },
        message:
          'Victoria Gardens Dev. Ltd still has ₦932,000.00 of WHT to remit. Record it in Finance → Taxes before archiving the company.',
      })
      await remitAs(tx, w, remitIn(w))
      await expect(archive()).rejects.toMatchObject({
        message: expect.stringContaining('still has ₦40,000.00 of WHT to remit'),
      })
      const row = await tx.execute<{ status: string }>(sql`select status::text from entities
        where organization_id = ${w.org.id} and id = ${w.victoria.id}`)
      expect(row.rows[0]?.status).toBe('active')
    }),
  )
})
