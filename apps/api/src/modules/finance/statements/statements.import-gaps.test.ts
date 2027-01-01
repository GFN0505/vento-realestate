import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { asReplica } from './statements.gaps.test-world'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1, gaps (plan §9 "Import"): dedupe and occurrence, limits, closing and
// period, balance column and continuity, unreadable rows, Undo.

const T = { timeout: 60_000 }
const day = (n: number) => addDays(TODAY, n)
const credit = (on: string, narration: string, amount: string, balance?: string) => ({
  on,
  narration,
  credit: amount,
  ...(balance && { balance }),
})

const start = (rowCount: number, account: string) => ({
  collectionAccountId: account,
  fileName: 'a.csv',
  fileBytes: 10,
  fileSha256: 'd'.repeat(64),
  headerRow: 1,
  mapping: { date: 'A', narration: 'B', credit: 'C', debit: 'D' },
  headings: {},
  rowCount,
})

describe('dedupe', T, () => {
  it('matches the same money written differently, and counts extra identical lines as new', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.importLines([credit(day(-2), 'SMS', '1,000')], { closing: '0.00' })
      const [y, m, d] = day(-2).split('-')
      const jobId = await w.stage([
        credit(`${d}/${m}/${y} 10:15:00`, ' sms ', '₦1,000.00'),
        credit(day(-2), 'SMS', '1000.00'),
        credit(day(-2), 'SMS', '1000.00'),
      ])
      expect(await w.statements().preview({ jobId })).toMatchObject({
        alreadyImported: 1,
        lines: 2,
      })
    }))

  it('keeps the same line on another account', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const line = [credit(day(-1), 'SAME', '5.00')]
      await w.importLines(line, { closing: '0.00' })
      await expect(
        w.importLines(line, { account: w.access, closing: '0.00' }),
      ).resolves.toBeDefined()
    }))
})

describe('limits and fields at Import', T, () => {
  it('starts 5,000 rows, refuses 5,001, and refuses more rows than declared', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const api = w.statements()
      await expect(api.start(start(5_001, w.wema))).rejects.toMatchObject({
        data: { reason: 'too_many_rows' },
      })
      await expect(api.start(start(5_000, w.wema))).resolves.toHaveProperty('jobId')
      const { jobId } = await api.start(start(1, w.wema))
      const row = (rowNumber: number) => ({
        rowNumber,
        cells: { date: TODAY, narration: 'X', credit: '1.00' },
      })
      await expect(api.addRows({ jobId, rows: [row(2), row(3)] })).rejects.toMatchObject({
        data: { reason: 'too_many_rows' },
      })
    }))

  it('will not preview or import before every row has arrived', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const api = w.statements()
      const { jobId } = await api.start(start(2, w.wema))
      await api.addRows({
        jobId,
        rows: [{ rowNumber: 2, cells: { date: TODAY, narration: 'X', credit: '1.00' } }],
      })
      await expect(api.preview({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_missing' },
      })
      await expect(
        api.import({ jobId, periodTo: TODAY, closingBalance: '1.00' }),
      ).rejects.toMatchObject({ data: { reason: 'rows_missing' } })
    }))

  it('wants a typed closing without balances and a period from the last line to today', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const api = w.statements()
      const jobId = await w.stage([credit(day(-2), 'X', '1.00')])
      const go = (periodTo: string, closingBalance: string | null) =>
        api.import({ jobId, periodTo, closingBalance })
      await expect(go(day(-2), null)).rejects.toMatchObject({ data: { reason: 'closing_needed' } })
      await expect(go(day(-3), '1.00')).rejects.toMatchObject({
        data: { reason: 'period_to_invalid' },
      })
      await expect(go(day(1), '1.00')).rejects.toMatchObject({
        data: { reason: 'period_to_invalid' },
      })
      await expect(go(TODAY, '-1.00')).resolves.toHaveProperty('statementId')
      await expect(go(TODAY, '-1.00')).rejects.toMatchObject({ code: 'CONFLICT' })
    }))

  it('refuses a closing balance too big for the column instead of failing', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const jobId = await w.stage([credit(TODAY, 'X', '1.00')])
      await tx.execute(sql`savepoint big`)
      const out = await w
        .statements()
        .import({ jobId, periodTo: TODAY, closingBalance: '9999999999999.00' })
        .then(
          () => 'imported',
          (e: { code?: string; cause?: { code?: string } }) => e.code ?? `pg ${e.cause?.code}`,
        )
      await tx.execute(sql`rollback to savepoint big`)
      expect(out).toBe('BAD_REQUEST')
    }))
})

describe('a balance column', T, () => {
  const file = () => [
    credit(day(-3), 'A', '10.00', '10.00'),
    credit(day(-2), 'B', '10.00', '20.00'),
    credit(day(-1), 'C', '10.00', '30.00'),
    credit(TODAY, 'D', '10.00', '40.00'),
  ]

  it('takes the closing and opening from the balances, newest first too', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([...file()].reverse())
      expect((await w.statements().get({ id })).statement).toMatchObject({
        openingBalance: '0.00',
        closingBalance: '40.00',
      })
    }))

  it('lets one unreadable row be skipped without losing the rest of the file', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const lines = file()
      lines[1] = { ...credit(day(-2), 'B', '10.00', '20.00'), on: '31/02/2026' }
      const jobId = await w.stage(lines)
      const p = await w.statements().skipRow({ jobId, rowNumber: 3, skip: true })
      expect(p.needsFix.filter((x) => !x.skipped)).toEqual([])
      expect(p).toMatchObject({ blocking: 0, lines: 3, closingBalance: '40.00' })
    }))

  it('does not warn that lines are missing when a file overlaps the last statement', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.importLines(file().slice(0, 3))
      const jobId = await w.stage(file().slice(1))
      const p = await w.statements().preview({ jobId })
      expect(p).toMatchObject({ alreadyImported: 2, lines: 1 })
      expect(p.continuity).toBeNull()
    }))

  it('warns when lines are missing between two statements', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.importLines(file().slice(0, 2))
      const jobId = await w.stage(file().slice(3))
      expect((await w.statements().preview({ jobId })).continuity).toMatchObject({
        lastClosing: '20.00',
        opening: '30.00',
      })
    }))

  it('never takes a statement imported later the same day as the one before', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const first = await w.importLines([credit(day(-1), 'A', '10.00', '10.00')])
      const later = await w.importLines([credit(day(-1), 'B', '5.00', '50.00')])
      expect((await w.statements().get({ id: first })).continuity).toBeNull()
      expect((await w.statements().get({ id: later })).continuity).toMatchObject({
        lastClosing: '10.00',
        opening: '45.00',
      })
    }))

  it('does not compare an older statement with a newer one', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.importLines(file().slice(2))
      const jobId = await w.stage(file().slice(0, 2))
      expect((await w.statements().preview({ jobId })).continuity).toBeNull()
    }))
})

describe('Undo', T, () => {
  it('is refused after 7 days', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit(TODAY, 'X', '1.00')], { closing: '1.00' })
      await asReplica(
        tx,
        sql`update import_jobs set imported_at = now() - interval '8 days', undo_until = now() - interval '1 day'
          where organization_id = ${w.org.id} and kind = 'bank_statement'`,
      )
      await expect(w.statements().undo({ statementId: id })).rejects.toMatchObject({
        data: { reason: 'undo_expired' },
      })
      expect((await w.statements().get({ id })).statement.canUndo).toBe(false)
    }))

  it('lets the same file be imported again, and a left note does not block it', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit(TODAY, 'X', '1.00')], { closing: '1.00' })
      await w.statements().leaveLine({ lineId: (await w.only(id)).id, note: 'Ask the bank' })
      await w.statements().undo({ statementId: id })
      await expect(
        w.importLines([credit(TODAY, 'X', '1.00')], { closing: '1.00' }),
      ).resolves.toBeDefined()
    }))
})
