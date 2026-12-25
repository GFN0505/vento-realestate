import { addDays, Decimal, trialBalanceInput, yearStartOf } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { cr, dr, type TestLine, writeEntry } from '../ledger.test-world'
import { accountLines } from './account-ledger'
import { trialBalance } from './trial-balance'
import { type RawViewsWorld, rawViewsWorld } from './views.test-world'

// Properties of the ledger's reads (Finance slice 4 plan §2 invariants, §9), over 200 random
// worlds each in its own savepoint: many lines on one day, naira and pounds, adjustment lines,
// mirrored reversals, and a random financial year start.
//   1. Every row's balance equals a naive window over the account's whole history, rolled at the
//      financial year start the row falls in (decision 0072): income and costs count only that
//      year's lines, retained earnings adds the company's income and costs before it. On any page
//      and page size; each page carries on from the one before; opening and closing likewise.
//   2. The trial balance as at any day balances; each row closes where its account ledger does
//      (balance sheet), nets its year's movement (income and costs), or adds earlier years'
//      result (retained earnings), the result summed here straight from the lines.

const WORLDS = 200
const ROLLBACK = new Error('rollback')
const FIRST = '2026-12-01'
const DAYS = 120

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rand = ReturnType<typeof rng>
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1))
const kobo = (r: Rand) => new Decimal(int(r, 1, 5_000_000)).div(100).toFixed(2)

type Accounts = { wema: string; gbp: string; others: string[] }

/** A balanced entry of 2–4 lines; a pound line now and then, rarely a ₦-only adjustment. */
function entryLines(r: Rand, w: RawViewsWorld, a: Accounts): TestLine[] {
  const lines: TestLine[] = []
  let net = new Decimal(0)
  const n = int(r, 1, 3)
  for (let i = 0; i < n; i++) {
    const side = r() < 0.5 ? dr : cr
    const pick = r()
    if (pick < 0.25) {
      const pounds = new Decimal(int(r, 1, 900_000)).div(100)
      const rate = new Decimal(int(r, 1_500_000_000, 2_100_000_000)).div(1_000_000)
      const adjustment = r() < 0.1
      const ngn = adjustment
        ? kobo(r)
        : pounds.times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
      const sign = side === dr ? 1 : -1
      lines.push(
        side(a.gbp, ngn, {
          currency: 'GBP',
          currencyAmount: adjustment ? '0.00' : pounds.times(sign).toFixed(2),
          fxRate: rate.toFixed(6),
          fxRateSource: 'cbn_official',
          fxRateDate: FIRST,
          collectionAccountId: w.gbp,
        }),
      )
      net = net.plus(side === dr ? ngn : new Decimal(ngn).negated())
      continue
    }
    const amount = kobo(r)
    const account = pick < 0.6 ? a.wema : (a.others[int(r, 0, a.others.length - 1)] ?? a.wema)
    const more = account === a.wema ? { collectionAccountId: w.wema } : {}
    lines.push(side(account, amount, more))
    net = net.plus(side === dr ? amount : new Decimal(amount).negated())
  }
  const other = a.others[int(r, 0, a.others.length - 1)] ?? a.wema
  if (net.isZero()) lines.push(dr(other, '1.00'), cr(other, '1.00'))
  else if (net.gt(0)) lines.push(cr(other, net.toFixed(2)))
  else lines.push(dr(other, net.negated().toFixed(2)))
  return lines
}

/** The mirror of an entry's lines: sides swapped, amounts negated. */
const mirror = (lines: readonly TestLine[]): TestLine[] =>
  lines.map((l) => ({
    ...l,
    debit: l.credit ?? '0',
    credit: l.debit ?? '0',
    currencyAmount: new Decimal(l.currencyAmount ?? 0).negated().toFixed(2),
  }))

async function fill(tx: DbOrTx, w: RawViewsWorld, a: Accounts, r: Rand) {
  const days = Array.from({ length: int(r, 2, 8) }, () => addDays(FIRST, int(r, 0, DAYS)))
  const written: { id: string; date: string; lines: TestLine[]; sourceId: string }[] = []
  for (let i = int(r, 4, 22); i > 0; i--) {
    const reverse = written.length > 0 && r() < 0.15
    const original = reverse ? written[int(r, 0, written.length - 1)] : undefined
    if (original) {
      // A mirrored reversal, the same day or later; one per original.
      written.splice(written.indexOf(original), 1)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: addDays(original.date, int(r, 0, 5)),
        lines: mirror(original.lines),
        reverses: original.id,
        sourceId: original.sourceId,
      })
      continue
    }
    const date = days[int(r, 0, days.length - 1)] ?? FIRST
    const lines = entryLines(r, w, a)
    const sourceId = crypto.randomUUID()
    const e = await writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      entryDate: date,
      lines,
      sourceId,
    })
    written.push({ id: e.id, date, lines, sourceId })
  }
}

type Oracle = { number: number; date: string; ngn: string; cur: string }

/** The naive window: every line of the account, its balance over the whole history. */
async function oracle(tx: DbOrTx, w: RawViewsWorld, accountId: string): Promise<Oracle[]> {
  const result = await tx.execute<Oracle>(sql`
    select e.number, l.entry_date::text as date,
      (sum(l.debit - l.credit) over w)::text as ngn, (sum(l.currency_amount) over w)::text as cur
    from journal_lines l join journal_entries e on e.id = l.entry_id
    where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id}
      and l.account_id = ${accountId}
    window w as (order by l.entry_date, e.number, l.position rows unbounded preceding)
    order by l.entry_date, e.number, l.position
  `)
  return result.rows
}

/** Σ of the company's income and cost lines before a day, straight from the lines. */
async function resultBefore(tx: DbOrTx, w: RawViewsWorld, day: string) {
  const result = await tx.execute<{ net: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as net
    from journal_lines l join ledger_accounts a on a.id = l.account_id
    where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id}
      and a.class in ('income', 'expense') and l.entry_date < ${day}
  `)
  return new Decimal(result.rows[0]?.net ?? 0)
}

const at = (rows: readonly Oracle[], before: string) => {
  const last = rows.filter((o) => o.date < before).at(-1)
  return new Decimal(last?.ngn ?? 0).toFixed(2)
}

describe('ledger reads, over random worlds', () => {
  it('agree with a naive window and the trial balance always balances', { timeout: 900_000 }, () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const a: Accounts = {
        wema: w.wemaChild,
        gbp: w.gbpChild,
        others: [],
      }
      for (const code of ['1240', '3200', '4200', '6100']) a.others.push(await w.accountId(code))
      const income = new Set([a.others[2], a.others[3]])
      const retained = await w.accountId('3100')
      const r = rng(20261225)
      let compared = 0
      let tbRows = 0
      for (let world = 0; world < WORLDS; world++) {
        await tx
          .transaction(async (inner) => {
            const fy = [1, 4, 12][int(r, 0, 2)] ?? 1
            await inner.execute(sql`update organizations set financial_year_start_month = ${fy}
              where id = ${w.org.id}`)
            await fill(inner, w, a, r)
            const ctx = { ...(await contextFor(inner, w.org.owner, w.org)), db: inner }
            const from = addDays(FIRST, int(r, -1, DAYS / 2))
            const to = addDays(from, int(r, 0, DAYS))
            const shifts = new Map<string, Decimal>()
            /** The roll for the financial year `day` falls in, for this account. */
            const shift = async (accountId: string, all: readonly Oracle[], day: string) => {
              const ys = yearStartOf(day, fy)
              if (income.has(accountId)) return new Decimal(at(all, ys)).negated()
              if (accountId !== retained) return new Decimal(0)
              const seen = shifts.get(ys) ?? (await resultBefore(inner, w, ys))
              shifts.set(ys, seen)
              return seen
            }
            const accounts = [a.wema, a.gbp, a.others[int(r, 0, 3)] ?? a.wema, retained]
            for (const accountId of accounts) {
              const all = await oracle(inner, w, accountId)
              const want: Oracle[] = []
              for (const o of all.filter((x) => x.date >= from && x.date <= to)) {
                const ngn = new Decimal(o.ngn).plus(await shift(accountId, all, o.date))
                want.push({ ...o, ngn: ngn.toFixed(2) })
              }
              const pageSize = int(r, 1, 9)
              const got: Oracle[] = []
              let last: Awaited<ReturnType<typeof accountLines>> | undefined
              for (let page = 1; page === 1 || (page - 1) * pageSize < want.length; page++) {
                last = await accountLines(ctx, {
                  entityId: w.victoria.id,
                  accountId,
                  from,
                  to,
                  page,
                  pageSize,
                })
                got.push(
                  ...last.items.map((l) => ({
                    number: Number(l.number.slice(3)),
                    date: l.entryDate,
                    ngn: l.balance.ngn,
                    cur: l.balance.currency?.amount ?? new Decimal(0).toFixed(2),
                  })),
                )
              }
              const norm = (o: Oracle, currency: boolean) => [
                o.number,
                o.date,
                new Decimal(o.ngn).toFixed(2),
                currency ? new Decimal(o.cur).toFixed(2) : null,
              ]
              const isGbp = accountId === a.gbp
              expect(
                got.map((o) => norm(o, isGbp)),
                `world ${world}`,
              ).toEqual(want.map((o) => norm(o, isGbp)))
              expect(last?.total).toBe(want.length)
              compared += want.length
              const opening = new Decimal(at(all, from)).plus(await shift(accountId, all, from))
              const closing = new Decimal(at(all, addDays(to, 1))).plus(
                await shift(accountId, all, to),
              )
              expect(last?.opening.ngn, `world ${world}`).toBe(opening.toFixed(2))
              expect(last?.closing.ngn, `world ${world}`).toBe(closing.toFixed(2))
            }
            const asAt = addDays(FIRST, int(r, -1, DAYS + 10))
            const tb = await trialBalance(
              ctx,
              trialBalanceInput.parse({
                entityId: w.victoria.id,
                asAt,
                period: r() < 0.5 ? 'year' : 'month',
              }),
            )
            expect(tb.balanced, `world ${world}`).toBe(true)
            expect(tb.totals.closingDr).toBe(tb.totals.closingCr)
            const yearStart = yearStartOf(asAt, fy)
            const earlier = await resultBefore(inner, w, yearStart)
            tbRows += tb.items.length
            for (const row of tb.items) {
              const all = await oracle(inner, w, row.account.id)
              const closing = new Decimal(at(all, addDays(asAt, 1)))
              const expected = income.has(row.account.id)
                ? closing.minus(at(all, yearStart))
                : row.account.code === '3100'
                  ? closing.plus(earlier)
                  : closing
              expect([row.account.code, row.closing]).toEqual([
                row.account.code,
                expected.toFixed(2),
              ])
            }
            throw ROLLBACK
          })
          .catch((e: unknown) => {
            if (e !== ROLLBACK) throw e
          })
      }
      // The worlds weren't empty: well over a thousand lines and hundreds of trial balance rows checked.
      expect(compared).toBeGreaterThan(1_500)
      expect(tbRows).toBeGreaterThan(400)
    }),
  )
})
