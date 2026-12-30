import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createEntity, createMember, createOrganization } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { clientAs } from '@/test/router-client'
import { payAs, payInput, payWorld, TOTAL } from '../bills/bills.pay.test-world'
import { reverseAs } from '../bills/bills-reversal.test-world'
import { readTaxesMonth } from './periods'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import {
  ADE_TAX_ID,
  accountBill,
  creditNotes,
  DEC,
  nrsKey,
  ogunKey,
  REMIT_ON,
  remitAs,
  remitIn,
  remittanceEntry,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Attacks on Record remittance and the Taxes reads (Finance slice 10 plan §9).

const T = { timeout: 120_000 }

/** One more payment to Lagos Roofing, paid on `on`: WHT is 2% of `total`. */
async function payLate(tx: DbOrTx, w: TaxesWorld, total: string, on: string, number: string) {
  const billId = await accountBill(tx, w, { number, total, vendorId: w.roofing.id })
  const out = await payAs(tx, w, await payInput(w, billId, total, { paidOn: on }), on)
  return { billId, paymentId: out.paymentId }
}

const month = async (w: TaxesWorld, today: string, m = DEC) => {
  const out = await readTaxesMonth(await w.ctx(), { entityId: w.victoria.id, month: m }, today)
  return out.companies[0]
}

const count = async (tx: DbOrTx, table: string, org: string) =>
  (
    await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)} where organization_id = ${org}`,
    )
  ).rows[0]?.n

describe('a month already remitted', () => {
  it('takes a later payment into a second remittance that numbers on', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const first = await remitAs(tx, w, remitIn(w))
      // Recorded after the remittance, dated before it, with kobo in the WHT.
      await payLate(tx, w, '1234567.89', '2026-12-22', 'LRC-LATE')

      expect((await month(w, REMIT_ON))?.periods[0]).toMatchObject({
        withheld: '916691.36',
        remitted: '892000.00',
        left: '24691.36',
        leftCount: 1,
        state: 'due_soon',
      })
      const second = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '24691.36', expectedCount: 1 }),
      )
      expect((await creditNotes(tx, w.org.id, second.remittanceId)).map((n) => n.number)).toEqual([
        3,
      ])
      expect(await remittanceEntry(tx, w.org.id, second.remittanceId)).toEqual([
        expect.objectContaining({ code: '2310', debit: '24691.36', contact: w.roofing.id }),
        expect.objectContaining({ credit: '24691.36', bank: w.wema }),
      ])
      expect(first.remittanceId).not.toBe(second.remittanceId)
      expect((await month(w, REMIT_ON))?.periods[0]).toMatchObject({
        left: '0.00',
        state: 'remitted',
      })
    }),
  )

  it('lets a late payment that was never remitted be reversed, leaving the month remitted', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      const late = await payLate(tx, w, '1000000.00', '2026-12-22', 'LRC-LATE')
      await reverseAs({ ...w, billId: late.billId, paymentId: late.paymentId })
      await settle(tx)

      const out = await readTaxesMonth(await w.ctx(), { entityId: w.victoria.id }, '2027-02-10')
      expect(out.month).toBe('2027-01') // nothing left anywhere: last month
      expect(out.companies[0]?.earlier).toEqual([])
      expect((await month(w, '2027-02-10'))?.periods[0]).toMatchObject({
        withheld: '892000.00',
        left: '0.00',
        state: 'remitted',
      })
    }),
  )
})

describe('authorities and vendors', () => {
  it('keeps the NRS and Ogun apart in accounts, items and credit note numbers', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const ogun = await remitAs(
        tx,
        w,
        remitIn(w, { ...ogunKey(w), expectedAmount: '40000.00', expectedCount: 1 }),
      )
      const nrs = await remitAs(tx, w, remitIn(w))

      expect((await remittanceEntry(tx, w.org.id, ogun.remittanceId)).map((l) => l.code)).toEqual([
        '2315',
        expect.any(String),
      ])
      expect((await remittanceEntry(tx, w.org.id, nrs.remittanceId)).map((l) => l.code)).toEqual([
        '2310',
        '2310',
        expect.any(String),
      ])
      expect((await creditNotes(tx, w.org.id, nrs.remittanceId)).map((n) => n.number)).toEqual([
        2, 3,
      ])
    }),
  )

  it('debits a vendor once for two payments and issues a note for each', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await payLate(tx, w, '1000000.00', '2026-12-21', 'LRC-2')
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { expectedAmount: '912000.00', expectedCount: 3 }),
      )
      expect(
        (await remittanceEntry(tx, w.org.id, out.remittanceId)).map((l) => [l.contact, l.debit]),
      ).toEqual([
        [w.bua.id, expect.any(String)],
        [w.roofing.id, '520000.00'],
        [null, '0.00'],
      ])
      expect(await creditNotes(tx, w.org.id, out.remittanceId)).toHaveLength(3)
    }),
  )

  it('prints the bill, its order and the amounts on a note', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const out = await remitAs(tx, w, remitIn(w))
      const [bua] = await creditNotes(tx, w.org.id, out.remittanceId)
      expect(bua?.snapshot).toMatchObject({
        number: 'WHT-CN-0001',
        bill: { number: 'BILL-0001', purchaseOrders: [expect.stringMatching(/^PO-/)] },
        payment: { paidOn: '2026-12-20', settled: TOTAL },
        totalWht: '392000.00',
        totalBase: '19600000.00',
      })
      expect(bua?.snapshot).toHaveProperty('bill.description', expect.stringMatching(/\S/))
    }),
  )

  it('never writes an individual’s whole tax ID into notes, entries or the audit', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const out = await remitAs(
        tx,
        w,
        remitIn(w, { ...ogunKey(w), expectedAmount: '40000.00', expectedCount: 1 }),
      )
      const [note] = await creditNotes(tx, w.org.id, out.remittanceId)
      expect(note?.snapshot).toMatchObject({ vendor: { tin: '••••4821' } })
      const dump = await tx.execute<{ t: string }>(sql`
        select coalesce(string_agg(t, ' '), '') as t from (
          select snapshot::text as t from wht_credit_notes where organization_id = ${w.org.id}
          union all select metadata::text from audit_events where organization_id = ${w.org.id}
          union all select description from journal_entries where organization_id = ${w.org.id}
          union all select memo from journal_lines where organization_id = ${w.org.id}) x`)
      expect(dump.rows[0]?.t.replace(/\D/g, '')).not.toContain(ADE_TAX_ID.replace(/\D/g, ''))
    }),
  )
})

describe('the audit', () => {
  it('records who, what and the note numbers, once each', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const out = await remitAs(tx, w, remitIn(w))
      const rows = await tx.execute(sql`
        select action, actor_user_id, target_id, metadata from audit_events
        where organization_id = ${w.org.id} and action like 'finance.wht%' order by action`)
      expect(rows.rows).toEqual([
        {
          action: 'finance.wht.remitted',
          actor_user_id: w.tunde.user.id,
          target_id: out.remittanceId,
          metadata: expect.objectContaining({
            entityId: w.victoria.id,
            period: DEC,
            authority: 'nrs',
            amount: '892000.00',
            count: 2,
            collectionAccountId: w.wema,
            entryId: expect.any(String),
          }),
        },
        {
          action: 'finance.wht_credit_note.issued',
          actor_user_id: w.tunde.user.id,
          target_id: out.remittanceId,
          metadata: expect.objectContaining({
            count: 2,
            first: 'WHT-CN-0001',
            last: 'WHT-CN-0002',
          }),
        },
      ])
    }),
  )
})

describe('the paid-on day', () => {
  it('may be open while the period’s own month is locked, but never inside the lock', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await expect(remitAs(tx, w, remitIn(w, { paidOn: '2026-12-31' }))).rejects.toMatchObject({
        data: { reason: 'books_locked' },
      })
      await expect(remitAs(tx, w, remitIn(w))).resolves.toMatchObject({ creditNotes: 2 })
    }),
  )

  it('is refused on the books’ start day', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await expect(
        remitAs(tx, w, remitIn(w, { month: '2026-11', paidOn: '2026-11-30' })),
      ).rejects.toMatchObject({ data: { reason: 'books_before_start' } })
    }),
  )
})

describe('a stale sheet and a month with nothing', () => {
  it('refuses a wrong amount or a wrong count and uses no credit note number', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      for (const more of [{ expectedAmount: '892000.01' }, { expectedCount: 3 }]) {
        await expect(remitAs(tx, w, remitIn(w, more))).rejects.toMatchObject({
          data: { reason: 'stale' },
        })
      }
      expect(await count(tx, 'wht_remittances', w.org.id)).toBe(0)
      const out = await remitAs(tx, w, remitIn(w))
      expect((await creditNotes(tx, w.org.id, out.remittanceId))[0]?.number).toBe(1)
    }),
  )

  it('has no period and nothing to remit when every payment was exempt', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const tax = w.client().finance.vendorTax
      const now = await tax.get({ vendorId: w.bua.id })
      await tax.update({
        vendorId: w.bua.id,
        version: now.version,
        resident: true,
        state: null,
        smallBusiness: true,
        smallCompanyDeclaredOn: '2026-12-01',
        taxId: { action: 'keep' },
      })
      const input = await payInput(w, w.billId, TOTAL, { paidOn: '2027-01-02' })
      await payAs(tx, w, input, '2027-01-02')
      const key = {
        entityId: w.victoria.id,
        month: '2027-01',
        authority: 'nrs' as const,
        state: null,
      }

      const out = await readTaxesMonth(
        await w.ctx(),
        { entityId: w.victoria.id, month: '2027-01' },
        '2027-02-01',
      )
      expect(out.companies[0]?.periods).toEqual([])
      expect(await remitStart(await w.ctx(), key, '2027-02-01')).toMatchObject({
        amount: '0.00',
        count: 0,
        blocked: { reason: 'nothing_to_remit' },
      })
    }),
  )
})

describe('February’s due dates', () => {
  it.each([
    ['2027-01-20', '2027-01', '2027-02-21', '2027-02-28', '2027-03-01'],
    ['2028-01-20', '2028-01', '2028-02-21', '2028-02-29', '2028-03-01'],
  ])(
    'clamps a payment of %s: NRS on the 21st, the state on the last day',
    (paidOn, m, nrsDue, stateDue, dayAfter) =>
      withRollback(async (tx) => {
        const w = await taxesWorld(tx, { ade: true, paidOn })
        const on = async (today: string) =>
          (await month(w, today, m))?.periods.map((p) => [p.key.authority, p.dueOn, p.state])

        expect(await on(stateDue)).toEqual([
          ['nrs', nrsDue, 'overdue'],
          ['state', stateDue, 'due_soon'],
        ])
        expect((await on(dayAfter))?.[1]).toEqual(['state', stateDue, 'overdue'])
      }),
    T.timeout,
  )
})

describe('the request key', () => {
  it('is refused for another user who sends it with a different account or day', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const input = remitIn(w)
      await remitAs(tx, w, input)
      await expect(
        remitAs(tx, w, { ...input, paidOn: '2027-01-14' }, REMIT_ON, w.org.owner),
      ).rejects.toMatchObject({ data: { reason: 'request_key_reused' } })
    }),
  )

  it('does not answer a member who cannot see the company', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const input = remitIn(w)
      await remitAs(tx, w, input)
      const outsider = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      await expect(
        recordRemittance(await w.ctx(outsider.user), input, REMIT_ON),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )
})

describe('other companies and organizations', () => {
  it('are NOT_FOUND to a member limited to another company, on every procedure', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const api = clientAs(tx, limited.user).client.finance.taxes
      const calls = [
        api.month({ entityId: w.victoria.id }),
        api.payments(nrsKey(w)),
        api.remitStart(nrsKey(w)),
        api.remit(remitIn(w)),
      ]
      for (const call of calls) await expect(call).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const own = await api.month({ month: DEC })
      expect(own.companies.map((c) => [c.entityId, c.periods])).toEqual([[w.parkview.id, []]])
    }),
  )

  it('are NOT_FOUND to another organization, whose list stays empty', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const other = await createOrganization(tx)
      await createEntity(tx, other)
      const api = clientAs(tx, other.owner).client.finance.taxes
      const calls = [
        api.month({ entityId: w.victoria.id }),
        api.payments(nrsKey(w)),
        api.remitStart(nrsKey(w)),
        api.remit(remitIn(w)),
      ]
      for (const call of calls) await expect(call).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await api.month({ month: DEC })).companies.flatMap((c) => c.periods)).toEqual([])
    }),
  )

  it('refuse another organization’s bank account', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const theirs = await payWorld(tx)
      await expect(
        remitAs(tx, w, remitIn(w, { collectionAccountId: theirs.wema })),
      ).rejects.toMatchObject({ data: { reason: 'account_unavailable' } })
    }),
  )

  it('offers no remit on an archived company, which refuses it', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await archiveEntityRow(tx, w.victoria)
      const period = (await month(w, REMIT_ON))?.periods[0]
      await expect(remitAs(tx, w, remitIn(w))).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(period?.can.remit).toBe(false)
    }),
  )
})

describe('each role', () => {
  it.each([
    ['owner', true, true],
    ['admin', true, true],
    ['finance', true, true],
    ['viewer', true, false],
    ['sales', false, false],
    ['project_manager', false, false],
    ['land_legal', false, false],
    ['hr', false, false],
    ['facility', false, false],
  ] as const)(
    '%s: reads %s, records %s',
    (role, reads, records) =>
      withRollback(async (tx) => {
        const w = await taxesWorld(tx)
        const who = await createMember(tx, w.org, { role })
        const api = clientAs(tx, who.user).client.finance.taxes
        const code = (p: Promise<unknown>) =>
          p.then(
            () => 'ok',
            (e: { code: string }) => e.code,
          )
        const read = reads ? 'ok' : 'FORBIDDEN'
        const write = records ? 'ok' : 'FORBIDDEN'

        expect(await code(api.month({ entityId: w.victoria.id }))).toBe(read)
        expect(await code(api.payments(nrsKey(w)))).toBe(read)
        expect(await code(api.remitStart(nrsKey(w)))).toBe(write)
        // The router uses the real clock for "today", so the day is one that has passed.
        expect(await code(api.remit(remitIn(w, { paidOn: '2026-12-20' })))).toBe(write)
      }),
    T.timeout,
  )
})
