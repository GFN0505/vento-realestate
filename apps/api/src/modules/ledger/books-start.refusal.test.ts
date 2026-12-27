import { addDays, dueDateText, lagosTodayIso } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { booksSettings } from '@/db/schema'
import { guardDetail } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { booksClosedError, readBooks } from './books'
import { ledgerWorld } from './ledger.test-world'
import { postingWorld } from './posting.test-world'
import { sourceClosedError } from './seam'

// The start refusal in words (Finance slice 3 plan §4, spec UI copy): the same sentence from the
// service and from 0093's guard (whose HINT is JSON naming the day and the company), the first
// day worked out at month ends and leap years, and a company name that needs escaping.

const wording = (company: string, first: string) =>
  `Books for ${company} in Vento Real Estate start on ${first}. Date it later, or ask your accountant to adjust the opening balances.`

async function world(tx: DbOrTx, start: string, o: { name?: string; sent?: boolean } = {}) {
  const w = await ledgerWorld(tx)
  if (o.name) {
    await tx.execute(sql`update entities set name = ${o.name}
      where organization_id = ${w.org.id} and id = ${w.parkview.id}`)
  }
  await tx
    .update(booksSettings)
    .set({ ledgerStartOn: start, openingSentAt: o.sent === false ? null : new Date() })
    .where(eq(booksSettings.entityId, w.parkview.id))
  return w
}

/** What the guard function raises for `on`, inside a savepoint. */
async function guard(tx: DbOrTx, w: { org: { id: string }; parkview: { id: string } }, on: string) {
  try {
    await tx.transaction((t) =>
      t.execute(
        sql`select ledger_source_open(${w.org.id}, ${w.parkview.id}, ${on}::date, 'A receipt')`,
      ),
    )
  } catch (error) {
    return error
  }
  throw new Error('expected the guard to refuse')
}

describe('the start refusal from the database', () => {
  it('reads like the service’s, naming the company and the first day', () =>
    withRollback(async (tx) => {
      const w = await world(tx, '2026-11-30')
      const error = await guard(tx, w, '2026-11-30')
      const mapped = sourceClosedError(error)
      expect(mapped).toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_before_start' },
        message: wording('Parkview Homes Ltd', '1 Dec 2026'),
      })
      const books = await readBooks(tx, w.org.id, w.parkview.id)
      expect(books && booksClosedError(books, 'books_before_start', '2026-11-30').message).toBe(
        mapped?.message,
      )
    }))

  it('carries a JSON hint with exactly the day, the company and the date typed (0103)', () =>
    withRollback(async (tx) => {
      const w = await world(tx, '2026-11-30')
      const { detail, hint } = guardDetail(await guard(tx, w, '2026-10-01'))
      expect(detail).toBe('books_before_start')
      expect(JSON.parse(hint ?? '')).toEqual({
        on: '2026-11-30',
        company: 'Parkview Homes Ltd',
        date: '2026-10-01',
      })
    }))

  it('names the first day across a month end, a year end, and a leap February', () =>
    withRollback(async (tx) => {
      for (const [start, first] of [
        ['2026-12-31', '1 Jan 2027'],
        ['2028-02-29', '1 Mar 2028'],
        ['2027-02-28', '1 Mar 2027'],
        ['2026-04-30', '1 May 2026'],
      ] as const) {
        const w = await world(tx, start)
        const mapped = sourceClosedError(await guard(tx, w, start))
        expect(mapped?.message, start).toBe(wording('Parkview Homes Ltd', first))
      }
    }))

  it('keeps a company name with quotes, a backslash, an ampersand and accents whole', () =>
    withRollback(async (tx) => {
      const name = `O'Neil "Homes" \\ Ṣọlá & Sons Ltd`
      const w = await world(tx, '2026-11-30', { name })
      const error = await guard(tx, w, '2026-11-30')
      expect(JSON.parse(guardDetail(error).hint ?? '').company).toBe(name)
      expect(sourceClosedError(error)?.message).toBe(wording(name, '1 Dec 2026'))
    }))

  it('refuses the start day itself and the days before it, and takes the day after', () =>
    withRollback(async (tx) => {
      const w = await world(tx, '2026-11-30')
      for (const on of ['2026-11-30', '2026-11-29', '2026-01-01', '2000-02-29']) {
        expect(guardDetail(await guard(tx, w, on)).detail, on).toBe('books_before_start')
      }
      await tx.execute(
        sql`select ledger_source_open(${w.org.id}, ${w.parkview.id}, '2026-12-01'::date, 'x')`,
      )
    }))

  it('does not refuse the start day while the opening balances are not sent', () =>
    withRollback(async (tx) => {
      const w = await world(tx, '2026-11-30', { sent: false })
      await tx.execute(
        sql`select ledger_source_open(${w.org.id}, ${w.parkview.id}, '2026-11-30'::date, 'x')`,
      )
    }))

  it('words the lock by its date, with the company in the hint', () =>
    withRollback(async (tx) => {
      const w = await world(tx, '2026-10-31')
      // A lock needs started books, and moves only with its event (0103).
      await tx.execute(sql`update books_settings set started_at = now()
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id}`)
      await lockBooksForTest(tx, w.org, w.parkview.id, '2026-11-30')
      const error = await guard(tx, w, '2026-11-30')
      expect(guardDetail(error).detail).toBe('books_locked')
      expect(JSON.parse(guardDetail(error).hint ?? '')).toEqual({
        on: '2026-11-30',
        company: 'Parkview Homes Ltd',
        date: '2026-11-30',
      })
      expect(sourceClosedError(error)?.message).toBe(
        'November 2026 is locked for Parkview Homes Ltd. Date it in December or ask for November to be reopened.',
      )
    }))
})

describe('the start refusal from a database not yet on 0093', () => {
  it('reads a plain day hint, with no company to name', () => {
    const old = Object.assign(new Error('guard'), {
      code: '23514',
      constraint: 'ledger_source_open',
      detail: 'books_before_start',
      hint: '2026-11-30',
    })
    expect(sourceClosedError(old)?.message).toBe(wording('this company', '1 Dec 2026'))
  })

  it.each(['{}', '[]', 'null', '"x"', '{"on":"2026-02-31","company":"Victoria"}', 'soon'])(
    'leaves the day out, never throwing, for a hint of the wrong shape: %s',
    (hint) => {
      const guard = (detail: string) =>
        Object.assign(new Error('guard'), {
          code: '23514',
          constraint: 'ledger_source_open',
          detail,
          hint,
        })
      const before = sourceClosedError(guard('books_before_start'))
      expect(before).toMatchObject({ code: 'CONFLICT', data: { reason: 'books_before_start' } })
      expect(before?.message).toMatch(
        /^That day is before the books for .+ in Vento Real Estate start\./,
      )
      expect(sourceClosedError(guard('books_locked'))?.message).toMatch(
        /^That month is locked for .+\. Date it later or ask for it to be reopened\.$/,
      )
    },
  )
})

describe('the start refusal from the service', () => {
  it('says the same words for any record dated on or before the start', () =>
    withRollback(async (tx) => {
      const today = lagosTodayIso()
      const w = await world(tx, today)
      const books = await readBooks(tx, w.org.id, w.parkview.id)
      if (!books) throw new Error('no books')
      expect(booksClosedError(books, 'books_before_start', today).message).toBe(
        wording('Parkview Homes Ltd', dueDateText(addDays(today, 1))),
      )
    }))
})

describe('the start refusal from a real receipt', () => {
  it('words a receipt dated the start day for its company, and records nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sale = await w.offer('A-02', w.adaeze.id)
      await ledgerReady(tx, w.org)
      await tx
        .insert(booksSettings)
        .values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          ledgerStartOn: TODAY,
          openingSentAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [booksSettings.organizationId, booksSettings.entityId],
          set: { ledgerStartOn: TODAY, openingSentAt: new Date() },
        })
      await expect(w.record(w.tunde.user, sale, '1000000.00')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_before_start' },
        message: wording('Victoria Gardens Dev. Ltd', dueDateText(addDays(TODAY, 1))),
      })
    }))
})
