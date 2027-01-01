import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { addRateRow } from '@/modules/ledger/fx/fx.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember, setOverride } from '@/test/factories'
import type { Tx } from './statements.gaps.test-world'
import { type StatementsWorld, statementsWorld } from './statements.test-world'

// Finance slice 14 PR 2 (plan §9 "Bank items"): Record bank item on a statement line. Three
// templates by direction, posted at once and balanced, the line matched for good, dated the first
// open day, refused on or before the books' start, foreign at the bank day's rate, and every
// permission, company and organization limit.

const T = { timeout: 60_000 }

type EntryLine = {
  code: string
  debit: string
  credit: string
  currency: string
  currency_amount: string
  entry_date: string
  number: number
}

async function entryLines(tx: Tx, w: StatementsWorld, lineId: string): Promise<EntryLine[]> {
  const r = await tx.execute<EntryLine>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit, l.currency,
      l.currency_amount::text as currency_amount, e.entry_date::text as entry_date, e.number
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${w.org.id} and e.source_type = 'bank_item'
      and e.source_id = ${lineId}
    order by l.debit desc`)
  return r.rows
}

/** The bank's own account (a child of 1100) reads "bank"; others their code. */
const codeOf = (l: EntryLine) => (l.code.startsWith('1100') ? 'bank' : l.code)

const balanced = (lines: EntryLine[]) => {
  const d = lines.reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0)
  const c = lines.reduce((s, l) => s + Math.round(Number(l.credit) * 100), 0)
  return d === c && d > 0
}

/** One credit and two debits on Wema: interest, a charge and WHT the bank took. */
async function threeLines(w: StatementsWorld, on = TODAY) {
  const id = await w.importLines(
    [
      { on, narration: 'CREDIT INTEREST', credit: '1,234.56' },
      { on, narration: 'SMS ALERT CHARGES', debit: '50.00' },
      { on, narration: 'WHT ON INTEREST', debit: '123.46' },
    ],
    { closing: '1061.10', periodTo: TODAY },
  )
  const [interest, charge, wht] = await w.lines(id)
  if (!interest || !charge || !wht) throw new Error('three lines')
  return { id, interest, charge, wht }
}

describe('the three templates', T, () => {
  it('post balanced at once, on the right accounts, and match the line for good', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const before = await w.bankBalance()
      const { interest, charge, wht } = await threeLines(w)
      const api = w.statements()
      const a = await api.bankItem({ lineId: interest.id, kind: 'interest_received' })
      const b = await api.bankItem({ lineId: charge.id, kind: 'bank_charges' })
      const c = await api.bankItem({ lineId: wht.id, kind: 'wht_deducted' })
      expect(a.entry.number).toMatch(/^JE-\d{4}/)
      expect(a.line.match).toBe('bank_item')
      expect(a.line.matched?.entry?.number).toBe(a.entry.number)
      expect(a.line.matchWords).toMatch(/Interest/i)

      const i = await entryLines(tx, w, interest.id)
      expect(balanced(i)).toBe(true)
      expect(i.map((l) => [codeOf(l), l.debit, l.credit])).toEqual([
        ['bank', '1234.56', '0.00'],
        ['4300', '0.00', '1234.56'],
      ])
      const ch = await entryLines(tx, w, charge.id)
      expect(balanced(ch)).toBe(true)
      expect(ch.map((l) => [codeOf(l), l.debit, l.credit])).toEqual([
        ['6400', '50.00', '0.00'],
        ['bank', '0.00', '50.00'],
      ])
      const wh = await entryLines(tx, w, wht.id)
      expect(balanced(wh)).toBe(true)
      expect(wh.map((l) => [codeOf(l), l.debit, l.credit])).toEqual([
        ['1310', '123.46', '0.00'],
        ['bank', '0.00', '123.46'],
      ])
      // The bank moves by the statement's own net.
      expect(Number(await w.bankBalance()) - Number(before)).toBeCloseTo(1061.1, 2)
      expect(b.line.match).toBe('bank_item')
      expect(c.line.match).toBe('bank_item')
      for (const l of [...i, ...ch, ...wh]) expect(l.entry_date).toBe(TODAY)

      // Matched for good: nothing else may take it, and the guard keeps it so.
      await expect(api.leaveLine({ lineId: charge.id, note: 'Later' })).rejects.toMatchObject({
        data: { reason: 'line_not_open' },
      })
      await expect(
        tx.execute(sql`update bank_statement_lines set match = null, bank_item_kind = null,
          posted_on = null where id = ${charge.id}`),
      ).rejects.toThrow()
    }))

  it('a retried submit answers the same entry; a second template is refused', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { charge } = await threeLines(w)
      const api = w.statements()
      const first = await api.bankItem({ lineId: charge.id, kind: 'bank_charges' })
      const again = await api.bankItem({ lineId: charge.id, kind: 'bank_charges' })
      expect(again.entry).toEqual(first.entry)
      expect(await entryLines(tx, w, charge.id)).toHaveLength(2)
      await expect(api.bankItem({ lineId: charge.id, kind: 'wht_deducted' })).rejects.toMatchObject(
        { data: { reason: 'line_not_open' } },
      )
      await expect(
        w.statements(w.aisha.user).bankItem({ lineId: charge.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ data: { reason: 'line_not_open' } })
    }))

  it('refuses a template on the wrong side', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { interest, charge } = await threeLines(w)
      const api = w.statements()
      await expect(
        api.bankItem({ lineId: interest.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'template_direction' } })
      await expect(
        api.bankItem({ lineId: charge.id, kind: 'interest_received' }),
      ).rejects.toMatchObject({ data: { reason: 'template_direction' } })
      expect(await entryLines(tx, w, interest.id)).toEqual([])
    }))

  it('audits ids and amounts, never the narration', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { charge } = await threeLines(w)
      await w.statements().bankItem({ lineId: charge.id, kind: 'bank_charges' })
      const rows = await tx
        .select({ metadata: auditEvents.metadata, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.bank_item.recorded'),
          ),
        )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.metadata).toMatchObject({ lineId: charge.id, amount: '50.00' })
      expect(JSON.stringify(rows)).not.toContain('SMS ALERT')
    }))
})

describe('dating', T, () => {
  it('a charge in a locked month posts on the first open day', () =>
    withRollback(async (tx) => {
      const lockedThrough = addDays(`${TODAY.slice(0, 7)}-01`, -1)
      const w = await statementsWorld(tx, { lockedThrough, startOn: addDays(TODAY, -60) })
      const { charge } = await threeLines(w, addDays(lockedThrough, -3))
      const out = await w.statements().bankItem({ lineId: charge.id, kind: 'bank_charges' })
      const lines = await entryLines(tx, w, charge.id)
      expect(lines[0]?.entry_date).toBe(addDays(lockedThrough, 1))
      expect(out.line.lineOn).toBe(addDays(lockedThrough, -3))
      expect(out.line.movedWords).toMatch(/because .* is locked/)
    }))

  it('the guard refuses a bank item dated inside a locked month', () =>
    withRollback(async (tx) => {
      const lockedThrough = addDays(`${TODAY.slice(0, 7)}-01`, -1)
      const w = await statementsWorld(tx, { lockedThrough, startOn: addDays(TODAY, -60) })
      const { charge } = await threeLines(w, addDays(lockedThrough, -3))
      await expect(
        tx.execute(sql`update bank_statement_lines set match = 'bank_item',
          bank_item_kind = 'bank_charges', posted_on = ${addDays(lockedThrough, -3)},
          matched_by_user_id = ${w.tunde.user.id}, matched_at = now() where id = ${charge.id}`),
      ).rejects.toThrow()
    }))

  it('refuses a line on or before the books start, and with the books not started', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { charge } = await threeLines(w, w.startOn)
      await expect(
        w.statements().bankItem({ lineId: charge.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ data: { reason: 'line_before_start' } })
      const other = await statementsWorld(tx, { started: false })
      const lines = await threeLines(other)
      await expect(
        other.statements().bankItem({ lineId: lines.charge.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ data: { reason: 'books_not_started' } })
    }))
})

describe('a foreign account', T, () => {
  const gbpCharge = async (w: StatementsWorld) => {
    const id = await w.importLines([{ narration: 'SWIFT CHARGES', debit: '25.00' }], {
      account: w.vgGbp,
      closing: '-25.00',
    })
    return w.only(id)
  }

  it("posts at the bank day's rate, the bank's side in pounds", () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await addRateRow(tx, w.org, { currency: 'GBP', date: TODAY, rate: '1955.50' })
      const line = await gbpCharge(w)
      await w.statements().bankItem({ lineId: line.id, kind: 'bank_charges' })
      const lines = await entryLines(tx, w, line.id)
      expect(balanced(lines)).toBe(true)
      const bank = lines.find((l) => l.currency === 'GBP')
      expect(bank).toMatchObject({ credit: '48887.50', currency_amount: '-25.00' })
      const fee = lines.find((l) => l.code.startsWith('6400'))
      expect(fee).toMatchObject({ debit: '48887.50', currency: 'NGN' })
      const r = await tx.execute<{ fx_rate: string; fx_rate_source: string }>(sql`
        select fx_rate::text, fx_rate_source::text from bank_statement_lines where id = ${line.id}`)
      expect(r.rows[0]).toEqual({ fx_rate: '1955.500000', fx_rate_source: 'cbn_official' })
    }))

  it('takes the rate given, and without any rate is refused', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const line = await gbpCharge(w)
      await expect(
        w.statements().bankItem({ lineId: line.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ data: { reason: 'fx_rate_missing' } })
      await expect(
        w.statements().bankItem({
          lineId: line.id,
          kind: 'bank_charges',
          fx: { rate: '1900', source: 'bank', date: addDays(TODAY, 1) },
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await w.statements().bankItem({
        lineId: line.id,
        kind: 'bank_charges',
        fx: { rate: '1900', source: 'bank', date: TODAY },
      })
      const bank = (await entryLines(tx, w, line.id)).find((l) => l.currency === 'GBP')
      expect(bank?.credit).toBe('47500.00')
    }))
})

describe('who may record one', T, () => {
  it('needs Accounting create: a Viewer, Sales, and Finance view only are refused', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { id, charge } = await threeLines(w)
      const vera = await createMember(tx, w.org, { role: 'viewer' })
      const reader = await createCustomRole(tx, w.org, {
        name: 'Statement reader',
        permissions: { finance: ['view'], accounting: ['view'] },
      })
      const rita = await createMember(tx, w.org, { role: 'viewer', roleId: reader.id })
      for (const user of [vera.user, w.grace.user, rita.user]) {
        await expect(
          w.statements(user).bankItem({ lineId: charge.id, kind: 'bank_charges' }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      expect((await w.lines(id)).every((l) => l.match === null)).toBe(true)
    }))

  it('is NOT_FOUND with the ledger feature off', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { charge } = await threeLines(w)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      await expect(
        w.statements().bankItem({ lineId: charge.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('another organization, another company and a project-limited member get NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const { id, charge } = await threeLines(w)
      const mine = await statementsWorld(tx)
      const pat = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const pia = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      for (const api of [mine.statements(), w.statements(pat.user), w.statements(pia.user)]) {
        await expect(
          api.bankItem({ lineId: charge.id, kind: 'bank_charges' }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await w.lines(id)).every((l) => l.match === null)).toBe(true)
    }))
})
