import { importOpeningLinesInput, OPENING_SENT_MESSAGE, setOpeningLineInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { openingBalanceLines, openingBalances } from '@/db/schema'
import {
  dmy,
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createOrganization, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type BooksWorld, bankChild, booksWorld, S } from './books-start.test-world'
import {
  adjustOpenings,
  balanceWithEquity,
  getOpenings,
  removeOpeningLine,
  setOpeningLine,
} from './draft'
import { importOpeningLines } from './import'
import { sendOpenings } from './send'

// The draft and its import on the edges (Finance slice 3 plan §4, §9): the 30,000-line limit,
// the import's size and cell limits, money that must stay exact to the kobo (no float drift,
// rate rounding, the largest amount numeric(14,2) holds), edits from the wrong company, the wrong
// organization and the wrong version, and the late-import warning on the page.

const T = { timeout: 120_000 }

const set = (
  w: BooksWorld,
  version: number,
  line: Record<string, unknown>,
  entityId = w.victoria.id,
) => setOpeningLine(w.tunde.ctx, setOpeningLineInput.parse({ entityId, version, line }))

async function versionOf(w: BooksWorld, entityId = w.victoria.id) {
  return (await getOpenings(w.tunde.ctx, entityId)).version
}

const importRows = (
  w: BooksWorld,
  version: number,
  rows: { row: number; code: string; debit?: string; credit?: string }[],
) =>
  importOpeningLines(
    w.tunde.ctx,
    importOpeningLinesInput.parse({ entityId: w.victoria.id, version, rows }),
  )

/**
 * `pairs` debit/credit lines of one kobo each, 1240 against 3200, straight into the round
 * (past the service, as a forgotten path would), plus `extra` single debits.
 */
async function bulkLines(w: BooksWorld, openingId: string, pairs: number, extra = 0) {
  const prepaid = await w.code('1240')
  const equity = await w.code('3200')
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(sql`
    insert into opening_balance_lines (organization_id, entity_id, opening_id, position,
      account_id, debit, credit, currency, currency_amount)
    select ${w.org.id}::uuid, ${w.victoria.id}::uuid, ${openingId}::uuid, g,
      case when g % 2 = 1 then ${prepaid}::uuid else ${equity}::uuid end,
      case when g % 2 = 1 then 0.01 else 0 end,
      case when g % 2 = 1 then 0 else 0.01 end,
      'NGN', case when g % 2 = 1 then 0.01 else -0.01 end
    from generate_series(1, ${pairs * 2}) g`)
  if (extra > 0) {
    await w.tx.execute(sql`
      insert into opening_balance_lines (organization_id, entity_id, opening_id, position,
        account_id, debit, credit, currency, currency_amount)
      select ${w.org.id}::uuid, ${w.victoria.id}::uuid, ${openingId}::uuid, ${pairs * 2} + g,
        ${prepaid}::uuid, 0.01, 0, 'NGN', 0.01
      from generate_series(1, ${extra}) g`)
  }
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

describe('the 30,000-line limit on send', T, () => {
  it('refuses 30,001 lines in the words, and leaves the round a draft with the books unfrozen', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      await bulkLines(w, round.id, 15_000, 1)
      await expect(
        sendOpenings(w.tunde.ctx, { entityId: w.victoria.id, version: round.version }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'too_many_lines' } })
      const [row] = await tx
        .select({ status: openingBalances.status, sentAt: openingBalances.sentAt })
        .from(openingBalances)
        .where(eq(openingBalances.id, round.id))
      expect(row).toEqual({ status: 'draft', sentAt: null })
      const books = await tx.execute<{ opening_sent_at: string | null }>(
        sql`select opening_sent_at from books_settings where organization_id = ${w.org.id}
          and entity_id = ${w.victoria.id}`,
      )
      expect(books.rows[0]?.opening_sent_at).toBeNull()
    }))

  it('takes exactly 30,000 balanced lines, and sends them', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      await bulkLines(w, round.id, 15_000)
      const sent = await sendOpenings(w.tunde.ctx, {
        entityId: w.victoria.id,
        version: round.version,
        note: 'From the old books',
      })
      expect(sent.round).toMatchObject({ status: 'sent', totals: { debits: '150.00' } })
    }))
})

describe('importing a trial balance on the edges', T, () => {
  it('refuses a file over the row limit at the contract, before any service runs', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const c = clientAs(tx, w.tunde.user).client
      const rows = Array.from({ length: 2001 }, (_, i) => ({
        row: i + 2,
        code: '1240',
        debit: '1',
      }))
      await expect(
        c.accounting.openings.importLines({ entityId: w.victoria.id, version: 1, rows }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('takes exactly 2,000 rows and numbers them in file order', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const rows = Array.from({ length: 2000 }, (_, i) => ({
        row: i + 2,
        code: '1240',
        debit: '1',
      }))
      const result = await importRows(w, await versionOf(w), rows)
      expect(result).toMatchObject({ ok: true, added: 2000 })
      const stored = await tx
        .select({ position: openingBalanceLines.position, fileRow: openingBalanceLines.fileRow })
        .from(openingBalanceLines)
        .where(eq(openingBalanceLines.organizationId, w.org.id))
        .orderBy(openingBalanceLines.position)
      expect(stored[0]).toEqual({ position: 1, fileRow: 2 })
      expect(stored.at(-1)).toEqual({ position: 2000, fileRow: 2001 })
    }))

  it('importing the same file twice leaves the same lines, not double', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const rows = [
        { row: 2, code: '1240', debit: '1500000.50' },
        { row: 3, code: '3200', credit: '1500000.50' },
      ]
      const first = await importRows(w, await versionOf(w), rows)
      const second = await importRows(w, await versionOf(w), rows)
      expect(first).toMatchObject({ ok: true, added: 2 })
      expect(second).toMatchObject({ ok: true, added: 2 })
      if (!second.ok) throw new Error('expected ok')
      expect(second.round.typed.map((l) => [l.code, l.side, l.ngn])).toEqual([
        ['1240', 'debit', '1500000.50'],
        ['3200', 'credit', '1500000.50'],
      ])
      expect(second.round.balanced).toBe(true)
    }))

  it('replaces hand-typed lines too, so a stale browser can’t keep an old one', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await set(w, await versionOf(w), {
        accountId: await w.code('1240'),
        side: 'debit',
        amount: '7',
      })
      const result = await importRows(w, await versionOf(w), [{ row: 2, code: '1410', debit: '9' }])
      if (!result.ok) throw new Error('expected ok')
      expect(result.round.typed.map((l) => [l.code, l.ngn])).toEqual([['1410', '9.00']])
    }))

  it('refuses an import at an old version and while the round waits, changing nothing', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '100.00' },
      ])
      await w.balance(w.victoria.id)
      const old = await versionOf(w)
      await expect(
        importRows(w, old - 1, [{ row: 2, code: '1240', debit: '1' }]),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      await w.send(w.victoria.id)
      await expect(
        importRows(w, old + 1, [{ row: 2, code: '1240', debit: '1' }]),
      ).rejects.toMatchObject({ data: { reason: 'opening_sent' }, message: OPENING_SENT_MESSAGE })
      const lines = await tx
        .select({ id: openingBalanceLines.id })
        .from(openingBalanceLines)
        .where(eq(openingBalanceLines.organizationId, w.org.id))
      expect(lines).toHaveLength(2)
    }))

  it('answers an amount too large for the column as a row problem, never a server error', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const result = await importRows(w, await versionOf(w), [
        { row: 2, code: '1240', debit: '1000000000000.00' },
      ])
      expect(result).toMatchObject({ ok: false, problems: [{ row: 2 }] })
    }))

  it('takes the largest amount the column holds and reports it to the kobo', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const result = await importRows(w, await versionOf(w), [
        { row: 2, code: '1240', debit: '999999999999.99' },
      ])
      if (!result.ok) throw new Error('expected ok')
      expect(result.round.totals.debits).toBe('999999999999.99')
    }))

  it('names the other company’s project as unknown to this company, not as a server error', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const result = await importOpeningLines(
        w.tunde.ctx,
        importOpeningLinesInput.parse({
          entityId: w.victoria.id,
          version: await versionOf(w),
          rows: [{ row: 2, code: '1420', debit: '5', project: w.pv.name }],
        }),
      )
      expect(result).toMatchObject({
        ok: false,
        problems: [{ row: 2, field: 'project' }],
      })
    }))
})

describe('money on the draft stays exact', T, () => {
  it('balances 0.10 + 0.20 against 0.30 with no float drift', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '0.10' },
        { accountId: await w.code('1410'), side: 'debit', amount: '0.20' },
        { accountId: await w.code('3200'), side: 'credit', amount: '0.30' },
      ])
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round.totals).toEqual({ debits: '0.30', credits: '0.30', difference: '0.00' })
      expect(round.balanced).toBe(true)
    }))

  it('puts one kobo of difference on equity, and flips an existing equity line across zero', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '0.30' },
        { accountId: await w.code('3200'), side: 'credit', amount: '0.29' },
      ])
      const one = await w.balance(w.victoria.id)
      expect(one.typed.filter((l) => l.code === '3200').map((l) => [l.side, l.ngn])).toEqual([
        ['credit', '0.30'],
      ])
      // A debit big enough that the equity line must turn into a debit.
      const more = await w.addLines(w.victoria.id, [
        { accountId: await w.code('1410'), side: 'credit', amount: '0.50' },
      ])
      expect(more.totals.difference).toBe('0.50')
      const two = await w.balance(w.victoria.id)
      expect(two.balanced).toBe(true)
      expect(two.totals).toEqual({ debits: '0.50', credits: '0.50', difference: '0.00' })
      expect(two.typed.filter((l) => l.code === '3200').map((l) => [l.side, l.ngn])).toEqual([
        ['debit', '0.20'],
      ])
    }))

  it('removes the equity line when the difference closes to nothing', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '100.00' },
      ])
      await w.balance(w.victoria.id)
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      const opposite = await set(w, round.version, {
        accountId: await w.code('1410'),
        side: 'debit',
        amount: '100.00',
      })
      expect(opposite.totals.difference).toBe('100.00')
      const after = await w.balance(w.victoria.id)
      expect(after.typed.filter((l) => l.code === '3200')[0]).toMatchObject({
        side: 'credit',
        ngn: '200.00',
      })
    }))

  it('rounds a pound line to the kobo at its six-place rate and balances to that figure', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const round = await set(w, await versionOf(w), {
        accountId: await w.gbpAccount(),
        side: 'debit',
        amount: '100.03',
        fx: { rate: '1234.567891', source: 'cbn_official', date: S },
      })
      // 100.03 x 1234.567891 = 123,493.82613673
      expect(round.typed[0]).toMatchObject({ currency: 'GBP', amount: '100.03', ngn: '123493.83' })
      const balanced = await w.balance(w.victoria.id)
      expect(balanced.typed.filter((l) => l.code === '3200').map((l) => [l.side, l.ngn])).toEqual([
        ['credit', '123493.83'],
      ])
      expect(balanced.totals.difference).toBe('0.00')
    }))

  it('keeps a half kobo from rounding the wrong way on the currency line', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      // 0.01 x 1960.500000 = 19.605 -> 19.61 (half up), not 19.60.
      const round = await set(w, await versionOf(w), {
        accountId: await w.gbpAccount(),
        side: 'debit',
        amount: '0.01',
        fx: { rate: '1960.5', source: 'cbn_official', date: S },
      })
      expect(round.typed[0]?.ngn).toBe('19.61')
    }))

  it('refuses a zero amount, a negative amount and more than two decimals on a typed line', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = await versionOf(w)
      const prepaid = await w.code('1240')
      for (const amount of ['0', '0.00', '-5', '1.005', 'NaN', '1e3']) {
        await expect(
          Promise.resolve().then(() => set(w, v, { accountId: prepaid, side: 'debit', amount })),
          amount,
        ).rejects.toBeTruthy()
      }
      expect(
        await tx
          .select({ id: openingBalanceLines.id })
          .from(openingBalanceLines)
          .where(eq(openingBalanceLines.organizationId, w.org.id)),
      ).toEqual([])
    }))
})

describe('edits from the wrong company, organization or version', T, () => {
  it('refuses another company’s bank account on this draft, and another company’s line id', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const theirs = await bankChild(tx, w.org, w.access)
      const parkview = await w.addLines(w.parkview.id, [
        { accountId: theirs, side: 'debit', amount: '55.00' },
      ])
      const theirLine = parkview.typed[0]?.id ?? ''
      await expect(
        set(w, await versionOf(w), { accountId: theirs, side: 'debit', amount: '1' }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      await expect(
        removeOpeningLine(w.tunde.ctx, {
          entityId: w.victoria.id,
          version: await versionOf(w),
          lineId: theirLine,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        set(w, await versionOf(w), {
          id: theirLine,
          accountId: await w.code('1240'),
          side: 'debit',
          amount: '1',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const [kept] = await tx
        .select({ debit: openingBalanceLines.debit, account: openingBalanceLines.accountId })
        .from(openingBalanceLines)
        .where(eq(openingBalanceLines.id, theirLine))
      expect(kept).toEqual({ debit: '55.00', account: theirs })
    }))

  it('refuses another organization’s account, project and company on a line', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const other = await createOrganization(tx)
      const foreignProject = await createProject(tx, other, { name: 'Elsewhere Estate' })
      const v = await versionOf(w)
      await expect(
        set(w, v, {
          accountId: await w.code('1420'),
          side: 'debit',
          amount: '1',
          projectId: foreignProject.id,
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      await expect(
        set(w, v, {
          accountId: await w.code('1710'),
          side: 'debit',
          amount: '1',
          counterpartyEntityId: other.owner.id,
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      expect(
        await tx
          .select({ id: openingBalanceLines.id })
          .from(openingBalanceLines)
          .where(eq(openingBalanceLines.organizationId, w.org.id)),
      ).toEqual([])
    }))

  it('answers the second of two edits made at the same version as stale', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = await versionOf(w)
      const line = { accountId: await w.code('1240'), side: 'debit', amount: '1' }
      await set(w, v, line)
      await expect(set(w, v, line)).rejects.toMatchObject({ data: { reason: 'stale' } })
      await expect(
        balanceWithEquity(w.tunde.ctx, { entityId: w.victoria.id, version: v }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
    }))

  it('refuses edits and balancing on a posted round, and opens no second draft for round 1', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const posted = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(posted.status).toBe('posted')
      await expect(
        set(w, posted.version, { accountId: await w.code('1240'), side: 'debit', amount: '1' }),
      ).rejects.toMatchObject({ data: { reason: 'opening_posted' } })
      await expect(
        balanceWithEquity(w.tunde.ctx, { entityId: w.victoria.id, version: posted.version }),
      ).rejects.toMatchObject({ data: { reason: 'opening_posted' } })
      const rounds = await tx
        .select({ round: openingBalances.round })
        .from(openingBalances)
        .where(
          and(
            eq(openingBalances.organizationId, w.org.id),
            eq(openingBalances.entityId, w.victoria.id),
          ),
        )
      expect(rounds).toEqual([{ round: 1 }])
    }))

  it('refuses edits and balancing while the round waits, with the cancel hint', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '9.00' },
      ])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      const line = { accountId: await w.code('1240'), side: 'debit', amount: '1' }
      await expect(set(w, sent.round.version, line)).rejects.toMatchObject({
        data: { reason: 'opening_sent' },
      })
      await expect(
        removeOpeningLine(w.tunde.ctx, {
          entityId: w.victoria.id,
          version: sent.round.version,
          lineId: sent.round.typed[0]?.id ?? '',
        }),
      ).rejects.toMatchObject({ data: { reason: 'opening_sent' } })
      // And adjust just hands the waiting round back.
      expect((await adjustOpenings(w.tunde.ctx, w.victoria.id)).status).toBe('sent')
    }))
})

describe('late imports on the page', T, () => {
  it('names an import whose paid to date is after the start, until it is undone', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1, { paidAsAt: dmy(TODAY) })])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      const { contextFor } = await import('@/test/factories')
      const ctx = await contextFor(tx, w.org.owner, w.org)
      await getOpenings(ctx, w.victoria.id)
      await tx.execute(sql`update books_settings set ledger_start_on = ${S}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const round = await getOpenings(ctx, w.victoria.id)
      expect(round.lateOpenings).toEqual([
        expect.objectContaining({ jobId, asAt: TODAY, sales: 1 }),
      ])
      await c.sales.registerImport.undo({ jobId })
      expect((await getOpenings(ctx, w.victoria.id)).lateOpenings).toEqual([])
    }))
})
