import { importOpeningLinesInput, setOpeningLineInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, openingBalanceLines, openingBalances } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { BEFORE, type BooksWorld, bankChild, booksWorld } from './books-start.test-world'
import { balanceWithEquity, getOpenings, removeOpeningLine, setOpeningLine } from './draft'
import { importOpeningLines } from './import'

// The draft (Finance slice 3 plan §4, §9 "Openings and approval"): round 1 is born empty on the
// first open; typed lines are checked in words (owner Q5: no control accounts); an import
// replaces every typed line or changes nothing; the difference goes on opening balance equity.

const T = { timeout: 60_000 }

async function lineCount(w: BooksWorld) {
  const [r] = await w.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(openingBalanceLines)
    .where(eq(openingBalanceLines.organizationId, w.org.id))
  return r?.n ?? 0
}

const set = (w: BooksWorld, version: number, line: Record<string, unknown>) =>
  setOpeningLine(w.tunde.ctx, setOpeningLineInput.parse({ entityId: w.victoria.id, version, line }))

describe('opening balances draft', T, () => {
  it('creates round 1 as an empty draft on the first open, once', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const first = await getOpenings(w.tunde.ctx, w.victoria.id)
      const again = await getOpenings(w.owner, w.victoria.id)
      expect(again.id).toBe(first.id)
      expect(first).toMatchObject({
        round: 1,
        status: 'draft',
        version: 1,
        startOn: null,
        typed: [],
        workedOut: [],
        totals: { debits: '0.00', credits: '0.00', difference: '0.00' },
        balanced: true,
        sent: null,
        posted: null,
        canAdjust: false,
        lateOpenings: [],
      })
      const rounds = await tx
        .select()
        .from(openingBalances)
        .where(eq(openingBalances.organizationId, w.org.id))
      expect(rounds).toHaveLength(1)
    }))

  it('works the four lines out from receipts on or before the start, beside the typed ones', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.paidOn('A-03', '5000000.00', TODAY)
      await w.setStart(w.victoria.id)
      const round = await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '10000000.00' },
      ])
      expect(round.workedOut).toEqual([
        {
          kind: 'buyer_money_held',
          code: '2200',
          accountName: 'Buyer money held',
          count: 1,
          ngn: '10000000.00',
          foreign: [],
        },
      ])
      expect(round).toMatchObject({
        totals: { debits: '10000000.00', credits: '10000000.00', difference: '0.00' },
        balanced: true,
      })
      expect(round.typed.map((l) => [l.code, l.side, l.ngn, l.currency])).toEqual([
        [expect.stringMatching(/^1100-\d\d$/), 'debit', '10000000.00', 'NGN'],
      ])
    }))

  it('adds, changes and removes typed lines at the version seen, and refuses a stale one', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      const v1 = await getOpenings(w.tunde.ctx, w.victoria.id)
      const v2 = await set(w, v1.version, { accountId: prepaid, side: 'debit', amount: '2000000' })
      const [line] = v2.typed
      expect(line).toMatchObject({ code: '1240', side: 'debit', ngn: '2000000.00', position: 1 })
      await expect(
        set(w, v1.version, { accountId: prepaid, side: 'credit', amount: '1' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      const v3 = await set(w, v2.version, {
        id: line?.id,
        accountId: prepaid,
        side: 'credit',
        amount: '2500000.00',
        memo: 'Site insurance',
      })
      expect(v3.typed).toMatchObject([{ id: line?.id, side: 'credit', ngn: '2500000.00' }])
      const v4 = await removeOpeningLine(w.tunde.ctx, {
        entityId: w.victoria.id,
        version: v3.version,
        lineId: line?.id ?? '',
      })
      expect(v4.typed).toEqual([])
    }))

  it('refuses control accounts, an account off for the company, a missing project and a missing rate', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      const refusals: [string, Record<string, unknown>, string, string][] = [
        [
          '2200',
          {},
          'control_account',
          'Buyer money held is worked out by Vento Real Estate from your receipts.',
        ],
        [
          '2100',
          {},
          'control_account',
          'Trade payables is posted by Vento Real Estate. Use accrued expenses for invoices still unpaid at the start.',
        ],
        ['1420', {}, 'project_needed', 'Pick the project for this line.'],
      ]
      for (const [code, more, reason, message] of refusals) {
        await expect(
          set(w, v, { accountId: await w.code(code), side: 'debit', amount: '100', ...more }),
          code,
        ).rejects.toMatchObject({ data: { reason }, message })
      }
      const access = await bankChild(tx, w.org, w.access)
      await expect(
        set(w, v, { accountId: access, side: 'debit', amount: '100' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_off' } })
      const gbp = await w.gbpAccount()
      await expect(
        set(w, v, { accountId: gbp, side: 'debit', amount: '100' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'fx_needed' } })
      const parkviewProject = await set(w, v, {
        accountId: await w.code('1420'),
        side: 'debit',
        amount: '100',
        projectId: w.pv.id,
      }).catch((e: unknown) => e)
      expect(parkviewProject).toMatchObject({ data: { reason: 'project_other_company' } })
      expect(await lineCount(w)).toBe(0)
    }))

  it('posts a foreign bank line at its own rate', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      const round = await set(w, v, {
        accountId: await w.gbpAccount(),
        side: 'debit',
        amount: '12600.00',
        fx: { rate: '1960', source: 'cbn_official', date: BEFORE },
      })
      expect(round.typed).toMatchObject([
        { currency: 'GBP', amount: '12600.00', ngn: '24696000.00', fx: { rate: '1960.000000' } },
      ])
    }))

  it('imports a trial balance: replaces the lines, and skips worked-out rows with their figure', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      await set(w, v, { accountId: prepaid, side: 'debit', amount: '1' })
      const current = await getOpenings(w.tunde.ctx, w.victoria.id)
      const result = await importOpeningLines(
        w.tunde.ctx,
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: current.version,
          rows: [
            { row: 2, code: '1410', debit: '420,000,000' },
            { row: 3, code: '1420', project: 'victoria gardens  phase 2', debit: '5000000' },
            { row: 4, code: '2200', credit: '1236500000' },
            { row: 5, code: '3010', credit: '425000000.00', memo: 'Share capital' },
          ],
        }),
      )
      if (!result.ok) throw new Error(JSON.stringify(result.problems))
      expect(result.added).toBe(3)
      expect(result.skipped).toEqual([
        {
          code: '2200',
          ngn: '1236500000.00',
          why: 'Worked out by Vento Real Estate from your receipts',
        },
      ])
      expect(result.round.typed.map((l) => [l.code, l.ngn, l.fileRow, l.projectId])).toEqual([
        ['1410', '420000000.00', 2, null],
        ['1420', '5000000.00', 3, w.vg.id],
        ['3010', '425000000.00', 5, null],
      ])
    }))

  it('checks a trial balance without saving it, so the replace can be confirmed', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      await set(w, v, { accountId: prepaid, side: 'debit', amount: '1' })
      const current = await getOpenings(w.tunde.ctx, w.victoria.id)
      const result = await importOpeningLines(
        w.tunde.ctx,
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: current.version,
          check: true,
          rows: [
            { row: 2, code: '1410', debit: '420,000,000' },
            { row: 3, code: '2200', credit: '1236500000' },
          ],
        }),
      )
      if (!result.ok) throw new Error(JSON.stringify(result.problems))
      expect(result.added).toBe(1)
      expect(result.skipped.map((x) => x.code)).toEqual(['2200'])
      const after = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(after.version).toBe(current.version)
      expect(after.typed.map((l) => l.code)).toEqual(['1240'])
    }))

  it('changes nothing when a row has a problem, and lists each by row and field', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      await set(w, v, { accountId: await w.code('1240'), side: 'debit', amount: '1' })
      const before = await getOpenings(w.tunde.ctx, w.victoria.id)
      const result = await importOpeningLines(
        w.tunde.ctx,
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: before.version,
          rows: [
            { row: 2, code: '1410', debit: '100' },
            { row: 3, code: '9999', debit: '100' },
            { row: 4, code: '2100', credit: '100' },
            { row: 5, code: '1420', debit: '100', project: 'Nowhere Estate' },
            { row: 6, code: '1240', debit: '1', credit: '1' },
            { row: 7, code: '1420', debit: '100' },
          ],
        }),
      )
      expect(result).toEqual({
        ok: false,
        problems: [
          { row: 3, field: 'code', message: "9999 isn't in the chart of accounts." },
          {
            row: 4,
            field: 'code',
            message:
              'Trade payables is posted by Vento Real Estate. Use accrued expenses for invoices still unpaid at the start.',
          },
          {
            row: 5,
            field: 'project',
            message: `No project called “Nowhere Estate” in ${w.victoria.name}.`,
          },
          { row: 6, field: 'credit', message: 'Enter a debit or a credit, not both' },
          { row: 7, field: 'project', message: '1420 needs a project' },
        ],
      })
      expect(await getOpenings(w.tunde.ctx, w.victoria.id)).toEqual(before)
    }))

  it('puts the difference on opening balance equity, worked-out lines included', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '13500000.00' },
      ])
      const balanced = await w.balance(w.victoria.id)
      expect(balanced.balanced).toBe(true)
      expect(balanced.typed.map((l) => [l.code, l.side, l.ngn])).toEqual([
        [expect.any(String), 'debit', '13500000.00'],
        ['3200', 'credit', '3500000.00'],
      ])
      // Already balanced: nothing changes, not even the version.
      expect(await w.balance(w.victoria.id)).toEqual(balanced)
      const [row] = await tx
        .select({ version: openingBalances.version })
        .from(openingBalances)
        .where(and(eq(openingBalances.organizationId, w.org.id)))
      expect(row?.version).toBe(balanced.version)
    }))

  it('imports intercompany rows naming the other company, and lists one it can’t find', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      const rows = (otherCompany: string) =>
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: v,
          rows: [
            { row: 2, code: '1710', debit: '50000000', otherCompany },
            { row: 3, code: '3010', credit: '50000000' },
          ],
        })
      const unknown = await importOpeningLines(w.tunde.ctx, rows('Nowhere Homes Ltd'))
      expect(unknown).toEqual({
        ok: false,
        problems: [
          {
            row: 2,
            field: 'otherCompany',
            message: 'No company called “Nowhere Homes Ltd” in this organization.',
          },
        ],
      })
      const itself = await importOpeningLines(w.tunde.ctx, rows(w.victoria.name))
      expect(itself).toMatchObject({
        ok: false,
        problems: [
          { row: 2, field: 'otherCompany', message: 'Pick another company of the group.' },
        ],
      })
      const ok = await importOpeningLines(w.tunde.ctx, rows('  parkview residences spv ltd '))
      if (!ok.ok) throw new Error(JSON.stringify(ok.problems))
      expect(ok.round.typed.map((l) => [l.code, l.counterpartyEntityId])).toEqual([
        ['1710', w.parkview.id],
        ['3010', null],
      ])
    }))

  it('names a foreign line that comes to nothing at its rate with its own reason', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      await expect(
        set(w, v, {
          accountId: await w.gbpAccount(),
          side: 'debit',
          amount: '0.01',
          fx: { rate: '0.1', source: 'cbn_official', date: BEFORE },
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'amount_zero' } })
    }))

  it('writes one audit event per change, with amounts before and after and no memo', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      const v1 = await getOpenings(w.tunde.ctx, w.victoria.id)
      const v2 = await set(w, v1.version, {
        accountId: prepaid,
        side: 'debit',
        amount: '2000000',
        memo: 'Insurance for Adaeze Okonkwo',
      })
      const id = v2.typed[0]?.id ?? ''
      const v3 = await set(w, v2.version, {
        id,
        accountId: prepaid,
        side: 'debit',
        amount: '2500000',
      })
      const v4 = await balanceWithEquity(w.tunde.ctx, {
        entityId: w.victoria.id,
        version: v3.version,
      })
      const v5 = await removeOpeningLine(w.tunde.ctx, {
        entityId: w.victoria.id,
        version: v4.version,
        lineId: id,
      })
      await importOpeningLines(
        w.tunde.ctx,
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: v5.version,
          rows: [
            { row: 2, code: '1410', debit: '1000' },
            { row: 3, code: '3010', credit: '1000' },
          ],
        }),
      )
      const events = await tx
        .select({
          action: auditEvents.action,
          before: auditEvents.before,
          after: auditEvents.after,
          metadata: auditEvents.metadata,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            sql`${auditEvents.action} like 'finance.opening_balances.%'`,
          ),
        )
        // In one test transaction every createdAt is the same now(); ids are uuidv7, which
        // Postgres 18 keeps increasing within a backend, so they give the writing order.
        .orderBy(auditEvents.id)
      expect(events.map((e) => e.action)).toEqual([
        'finance.opening_balances.line_set',
        'finance.opening_balances.line_set',
        'finance.opening_balances.balanced',
        'finance.opening_balances.line_removed',
        'finance.opening_balances.imported',
      ])
      const line = (ngn: string) => ({
        account: '1240 Prepayments',
        side: 'debit',
        ngn,
        currency: 'NGN',
        currencyAmount: ngn,
      })
      expect(events[0]).toMatchObject({ before: null, after: line('2000000.00') })
      expect(events[1]).toMatchObject({ before: line('2000000.00'), after: line('2500000.00') })
      expect(events[2]).toMatchObject({
        before: null,
        after: { account: '3200 Opening balance equity', side: 'credit', ngn: '2500000.00' },
        metadata: { difference: '2500000.00' },
      })
      expect(events[3]).toMatchObject({ before: line('2500000.00'), after: null })
      expect(events[4]?.metadata).toMatchObject({ added: 2, replaced: 1, skipped: 0 })
      expect(JSON.stringify(events)).not.toContain('Adaeze')
    }))
})
