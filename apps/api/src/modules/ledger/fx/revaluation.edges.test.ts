import { randomUUID } from 'node:crypto'
import {
  addDays,
  Decimal,
  MAX_REVALUATION_UNITS,
  nothingToRevalueMessage,
  postRevaluationInput,
  ratesMissingMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, startBooks } from '@/test/factories'
import { closeChecklistOf } from '../close/checklist-read'
import { bankAccount, cr, dr, type TestLine, writeEntry } from '../ledger.test-world'
import { reverseEntry } from '../manual/reverse'
import { ledgerOf, START } from '../posting.test-world'
import { collectionAccountBalances, readCashTile } from '../views/balances'
import { sourceRefs } from '../views/sources'
import { revaluableMonthEnds, revaluationCompanyOf } from './company'
import { addRateRow } from './fx.test-world'
import { postRevaluation } from './post-run'
import { NEXT, ON, type RevaluationWorld, revaluationWorld } from './revaluation.test-world'
import { revaluationRunOf } from './runs-read'
import { kindOf } from './state'

// Revaluation's edges (Finance slice 7 plan §2 rules 4–9, §5, §9; decision 0078): rounding per
// unit, mixed currencies, settled balances, what never revalues, the next month, limits, the
// checklist, Cash's wording, isolation and the audit. Balances are written straight to the lines
// (as ledger.test-world does), so each figure is exact.

const T = { timeout: 120_000 }

const reason = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { data?: { reason?: string }; code?: string }) => e.data?.reason ?? e.code ?? String(e),
  )

/** A GBP or USD line of `amount` (signed) carried at `ngn` (positive naira, the amount's sign). */
function foreign(
  accountId: string,
  amount: string,
  ngn: string,
  o: Partial<TestLine> & { currency?: string } = {},
): TestLine {
  const debit = !amount.startsWith('-')
  return (debit ? dr : cr)(accountId, ngn, {
    currency: 'GBP',
    currencyAmount: amount,
    // Booked at the rate the two figures imply, so the line's own check holds.
    fxRate: new Decimal(ngn).div(new Decimal(amount).abs()).toFixed(6),
    fxRateSource: 'cbn_official',
    fxRateDate: START,
    ...o,
  })
}

/** Writes the lines dated `on`, balanced to suspense in naira. */
async function book(tx: DbOrTx, w: RevaluationWorld, lines: TestLine[], on: string = TODAY) {
  const suspense = await w.accountId('2290')
  const net = lines.reduce((t, l) => t.plus(l.debit ?? 0).minus(l.credit ?? 0), new Decimal(0))
  const balancing = net.isZero() ? [] : [(net.gt(0) ? cr : dr)(suspense, net.abs().toFixed(2))]
  await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    entryDate: on,
    lines: [...lines, ...balancing],
  })
}

const gbpBank = (w: RevaluationWorld, amount: string, ngn: string) =>
  foreign(w.gbpAccount, amount, ngn, { collectionAccountId: w.vgGbp })
const usdBank = (w: RevaluationWorld, amount: string, ngn: string) =>
  foreign(w.usdAccount, amount, ngn, {
    currency: 'USD',
    collectionAccountId: w.vgUsd,
  })

const owed = (w: RevaluationWorld, subscriptionId: string, amount: string, ngn: string) =>
  foreign(w.payable, amount, ngn, {
    subscriptionId,
    contactId: w.adaeze.id,
    projectId: w.vg.id,
  })

const runsAndAudits = async (tx: DbOrTx, w: RevaluationWorld) => {
  const { rows } = await tx.execute<{ runs: number; audits: number }>(sql`select
    (select count(*) from fx_revaluations where organization_id = ${w.org.id})::int as runs,
    (select count(*) from audit_events where organization_id = ${w.org.id}
      and action = 'finance.revaluation.posted')::int as audits`)
  return rows[0]
}

const item = async (tx: DbOrTx, w: RevaluationWorld, key: string, through = ON) => {
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const list = await closeChecklistOf(ctx, { entityId: w.victoria.id, through })
  const found = list.items.find((i) => i.key === key)
  if (!found) throw new Error(`no ${key} item`)
  return found
}

describe('the dates a company can revalue', () => {
  it('offers 29 February of a leap year on the day itself, not the day before', () => {
    expect(revaluableMonthEnds('2028-02-29', '2027-11-30', null)).toEqual([
      '2028-02-29',
      '2028-01-31',
      '2027-12-31',
    ])
    expect(revaluableMonthEnds('2028-02-28', '2027-11-30', null)[0]).toBe('2028-01-31')
    expect(kindOf('2028-02-29', '2027-11-30')).toBe('month_end')
    expect(() => kindOf('2028-02-28', '2027-11-30')).toThrow()
  })

  it('keeps the latest 24, drops locked months and is empty before the first month-end', () => {
    const many = revaluableMonthEnds('2029-06-30', '2026-11-30', null)
    expect(many).toHaveLength(24)
    expect([many[0], many.at(-1)]).toEqual(['2029-06-30', '2027-07-31'])
    expect(revaluableMonthEnds('2027-02-28', '2026-11-30', '2027-01-31')).toEqual(['2027-02-28'])
    expect(revaluableMonthEnds('2026-12-30', '2026-11-30', null)).toEqual([])
  })
})

describe('rounding and mixed currencies', T, () => {
  it('rounds half a kobo away from zero, once for each unit and never on a total', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const first = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1960' } })
      const second = await w.offer('A-03', w.adaeze.id, { fx: { rate: '1960' } })
      await book(tx, w, [
        gbpBank(w, '0.01', '19.60'),
        usdBank(w, '-0.01', '14.00'),
        owed(w, first, '-0.01', '19.60'),
        owed(w, second, '-0.01', '19.60'),
      ])
      await w.rate('1975.5')
      await w.rate('1400.5', { currency: 'USD' })
      const seen = await w.preview()
      expect(seen.units.map((u) => [u.newNgn, u.difference])).toEqual([
        ['19.76', '0.16'],
        ['-14.01', '-0.01'],
        ['-19.76', '-0.16'],
        ['-19.76', '-0.16'],
      ])
      expect(seen.totals).toEqual([
        { currency: 'GBP', net: '-0.16' },
        { currency: 'USD', net: '-0.01' },
      ])
      const out = await w.revalue()
      expect(out.run.net).toBe('-0.17')
    }))

  it('posts an offset for each currency when a gain and a loss cancel, and says net ₦0.00', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00'), usdBank(w, '100.00', '140000.00')])
      await w.rate('1970')
      await w.rate('1390', { currency: 'USD' })
      const out = await w.revalue()
      expect(out.notice).toBe(
        `Revaluation at ${out.notice.split(' at ')[1]?.split(' posted')[0]} posted · ${out.run.number} · net ₦0.00`,
      )
      const entry = (await ledgerOf(tx, w.org.id, w.victoria.id)).find(
        (e) => e.id === out.run.entryId,
      )
      expect(entry?.rows.filter((r) => r.code === '7110').map((r) => [r.debit, r.credit])).toEqual([
        ['0.00', '1000.00'],
        ['1000.00', '0.00'],
      ])
    }))

  it('names every currency that has no rate, and the one still missing, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00'), usdBank(w, '100.00', '140000.00')])
      expect((await w.preview()).message).toBe(ratesMissingMessage(['GBP', 'USD'], ON))
      await w.rate('1975')
      expect((await w.preview()).message).toBe(ratesMissingMessage(['USD'], ON))
      expect(await reason(w.revalue())).toBe('rate_missing')
      expect(await runsAndAudits(tx, w)).toEqual({ runs: 0, audits: 0 })
    }))
})

describe('balances that are settled, or never revalued', T, () => {
  it('clears naira left on an emptied bank account, after asking for its currency’s rate', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await book(tx, w, [gbpBank(w, '-100.00', '197500.00')])
      expect((await w.preview()).blocked).toBe('rate_missing')
      await w.rate('1975')
      const seen = await w.preview()
      expect(seen.units).toEqual([
        expect.objectContaining({
          balance: '0.00',
          carryingNgn: '-1500.00',
          newNgn: '0.00',
          difference: '1500.00',
          settled: true,
        }),
      ])
      const posted = await w.revalue()
      const run = await revaluationRunOf(w.ctx, { id: posted.run.id })
      expect(run.units).toEqual(seen.units)
      expect((await w.preview()).units).toEqual([])
    }))

  it('takes no unit from 2200, 2210 or any other account that doesn’t revalue', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const dims = { subscriptionId: sale, contactId: w.chidi.id, projectId: w.vg.id }
      await book(tx, w, [
        foreign(w.held, '-500.00', '980000.00', dims),
        foreign(await w.accountId('2210'), '-50.00', '98000.00', dims),
        foreign(await w.accountId('1240'), '550.00', '1078000.00'),
      ])
      const seen = await w.preview()
      expect(seen).toMatchObject({ units: [], rates: [], blocked: 'nothing', changed: 0 })
      expect((await item(tx, w, 'revaluation')).state).toBe('done')
    }))
})

describe('the next month, and a stale page', T, () => {
  it('leaves money dated after the month-end out, then moves only the new month’s change', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await book(tx, w, [gbpBank(w, '10.00', '19600.00')], addDays(ON, 1))
      await w.rate('1975')
      await w.rate('1980', { date: NEXT })
      expect((await w.revalue()).run.net).toBe('1500.00')
      const next = await w.preview({ on: NEXT })
      expect(next.units[0]).toMatchObject({
        balance: '110.00',
        carryingNgn: '217100.00',
        newNgn: '217800.00',
        difference: '700.00',
      })
    }))

  it('refuses a preview made before a better rate was added, and a repeated post', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await w.rate('1975', { source: 'bank' })
      const seen = await w.preview()
      await w.rate('1980')
      const post = (digest: string) =>
        postRevaluation(
          w.ctx,
          postRevaluationInput.parse({ entityId: w.victoria.id, on: ON, digest }),
          ON,
        )
      expect(await reason(post(seen.digest))).toBe('revaluation_changed')
      const fresh = await w.preview()
      await post(fresh.digest)
      expect(await reason(post(fresh.digest))).toBe('nothing_to_revalue')
      expect((await w.preview()).message).toBe(nothingToRevalueMessage(ON))
      expect(await runsAndAudits(tx, w)).toEqual({ runs: 1, audits: 1 })
    }))

  it('audits every run, the second with its own net', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await w.rate('1975')
      await w.revalue()
      await book(tx, w, [gbpBank(w, '10.00', '19600.00')])
      await w.revalue()
      expect(await runsAndAudits(tx, w)).toEqual({ runs: 2, audits: 2 })
      const { rows } = await tx.execute<{ net: string; who: string }>(sql`
        select metadata->>'net' as net, actor_user_id as who from audit_events
        where organization_id = ${w.org.id} and action = 'finance.revaluation.posted'
        order by metadata->>'entryNumber'`)
      expect(rows.map((r) => [r.net, r.who])).toEqual([
        ['1500.00', w.tunde.user.id],
        ['150.00', w.tunde.user.id],
      ])
    }))

  it('keeps the run’s rate among the choices however many newer rates are added', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      const used = await w.rate('1970', { date: addDays(ON, -7), source: 'manual' })
      await w.revalue()
      for (let d = 0; d <= 5; d++) {
        await w.rate('1975', { date: addDays(ON, -d) })
        await w.rate('1976', { date: addDays(ON, -d), source: 'bank' })
      }
      const [gbp] = (await w.preview()).rates
      expect(gbp?.chosen?.id).toBe(used)
      expect(gbp?.options.map((o) => o.id)).toContain(used)
    }))
})

describe('limits', T, () => {
  /** `n` refunds payable units of −£1 each, guards off (the sales aren't real). Test DB only. */
  async function manyUnits(tx: DbOrTx, w: RevaluationWorld, n: number) {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`
      with e as (
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count)
        values (${w.org.id}, ${w.victoria.id}, 900000, ${TODAY}, 'fx_revaluation', ${randomUUID()},
          'posted', 'Bulk', ${n + 1}) returning id, entry_date
      )
      insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount, fx_rate, fx_rate_source,
        fx_rate_date, subscription_id)
      select ${w.org.id}, ${w.victoria.id}, e.id, e.entry_date, g, ${w.payable}, 0, 1960, 'GBP',
        -1, 1960, 'cbn_official', e.entry_date, gen_random_uuid()
      from e, generate_series(1, ${sql.raw(String(n))}) g`)
    await tx.execute(sql`set local session_replication_role = origin`)
  }

  it('previews 5,000 foreign balances', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await manyUnits(tx, w, MAX_REVALUATION_UNITS)
      await w.rate('1975')
      const seen = await w.preview()
      expect(seen.units).toHaveLength(MAX_REVALUATION_UNITS)
      expect(seen.net).toBe('-75000.00')
    }))

  it('refuses 5,001 in words, on the preview and the post, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await manyUnits(tx, w, MAX_REVALUATION_UNITS + 1)
      await w.rate('1975')
      await expect(w.preview()).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'too_many_rows' },
        message: expect.stringContaining('5,001 foreign balances'),
      })
      const post = postRevaluation(
        w.ctx,
        postRevaluationInput.parse({ entityId: w.victoria.id, on: ON, digest: 'x' }),
        ON,
      )
      expect(await reason(post)).toBe('too_many_rows')
      expect(await runsAndAudits(tx, w)).toEqual({ runs: 0, audits: 0 })
    }))

  it('refuses a run whose currency total is too large though each balance fits', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const first = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1960' } })
      const second = await w.offer('A-03', w.adaeze.id, { fx: { rate: '1960' } })
      await book(tx, w, [
        owed(w, first, '-400000000.00', '400000000.00'),
        owed(w, second, '-400000000.00', '400000000.00'),
      ])
      await w.rate('1975')
      const seen = await w.preview()
      expect(seen.blocked).toBe('too_large')
      expect(await reason(w.revalue())).toBe('amount_too_large')
      expect(await runsAndAudits(tx, w)).toEqual({ runs: 0, audits: 0 })
    }))
})

describe('the checklist’s item', T, () => {
  it('shows the five largest moves first and counts the rest', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const pounds = [1, 7, 3, 6, 2, 5, 4]
      // Guards off for the write alone: the seven sales aren't real (test DB only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await book(
        tx,
        w,
        pounds.map((p) => owed(w, randomUUID(), `-${p}.00`, `${p * 1960}.00`)),
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.rate('1975')
      const found = await item(tx, w, 'revaluation')
      expect(found).toMatchObject({ count: 7, amount: '420.00', more: 2 })
      expect(found.rows.map((r) => r.amount)).toEqual([
        '-105.00',
        '-90.00',
        '-75.00',
        '-60.00',
        '-45.00',
      ])
    }))

  it('doesn’t say balances are at the rate when a rate is too large to work them out', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '12600.00', '24696000.00')])
      await w.rate('99999999999', { source: 'manual' })
      const found = await item(tx, w, 'revaluation')
      expect(found.state).toBe('open')
      expect(found.detail).not.toMatch(/^Foreign balances are at/)
    }))

  it('leaves Refunds payable done while a revalued refund is still owed', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const terms = { percent: '0.00', clause: null }
      await w.setTerms(terms, terms)
      const sub = await w.paidSale('A-02', { fx: '1960', amount: '1000.00' })
      await w.endWithRefund(sub, 'cancelled')
      const before = await item(tx, w, 'refunds_payable')
      expect(before.state).toBe('done')
      await w.rate('1975')
      await w.revalue()
      expect(await item(tx, w, 'refunds_payable')).toEqual(before)
    }))
})

describe('Cash and bank wording', T, () => {
  /** Parkview with a GBP account that has never held money. */
  async function emptyParkviewGbp(tx: DbOrTx, w: RevaluationWorld) {
    const id = await bankAccount(tx, w.org, w.parkview.id, {
      bankName: 'Access Bank',
      number: '5550001111',
      currency: 'GBP',
    })
    await startBooks(tx, w.org, w.parkview.id, { startOn: START })
    return id
  }

  it('isn’t put back to booked rates by another company’s empty GBP account', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const empty = await emptyParkviewGbp(tx, w)
      await book(tx, w, [gbpBank(w, '12600.00', '24696000.00')])
      await w.rate('1975')
      await w.revalue()
      const read = await collectionAccountBalances(w.ctx, [empty], ON)
      expect(read.items[0]?.balance).toMatchObject({ ngn: '0.00' })
      const tile = await readCashTile(w.ctx, { on: ON })
      expect(tile?.byCurrency).toEqual([
        { currency: 'GBP', amount: '12600.00', revaluedOn: ON, laterBooked: false },
      ])
    }))

  it('says booked rates when another company’s GBP money was never revalued', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const other = await emptyParkviewGbp(tx, w)
      await book(tx, w, [gbpBank(w, '12600.00', '24696000.00')])
      const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${other}`)
      const suspense = await w.accountId('2290')
      await writeEntry(tx, w.org, {
        entityId: w.parkview.id,
        entryDate: TODAY,
        lines: [
          foreign(rows[0]?.id ?? '', '10.00', '19600.00', { collectionAccountId: other }),
          cr(suspense, '19600.00'),
        ],
      })
      await w.rate('1975')
      await w.revalue()
      const tile = await readCashTile(w.ctx, { on: ON })
      expect(tile?.byCurrency).toEqual([
        { currency: 'GBP', amount: '12610.00', revaluedOn: null, laterBooked: false },
      ])
    }))
})

describe('isolation and the posted entry', T, () => {
  it('never offers or accepts another organization’s rate', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      const other = await createOrganization(tx)
      const theirs = await addRateRow(tx, other, { date: ON, rate: '1975', currency: 'GBP' })
      expect((await w.preview()).blocked).toBe('rate_missing')
      const pick = [{ currency: 'GBP' as const, rateId: theirs }]
      expect(await reason(w.preview({ rates: pick }))).toBe('rate_not_offered')
      await w.rate('1980')
      expect((await w.preview()).rates[0]?.options).toHaveLength(1)
    }))

  it('lets a member limited to Victoria Gardens post it, and keeps Parkview from them', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await w.rate('1975')
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.victoria.id],
      })
      const ctx = await contextFor(tx, limited.user, w.org)
      expect((await w.revalue({ as: ctx })).run.by).toBe(limited.user.name)
      const parkview = revaluationCompanyOf(ctx, { entityId: w.parkview.id }, ON)
      expect(await reason(parkview)).toBe('NOT_FOUND')
    }))

  it('names the run as the entry’s source, and the entry can’t be reversed by hand', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      await book(tx, w, [gbpBank(w, '100.00', '196000.00')])
      await w.rate('1975')
      const out = await w.revalue()
      const sources = await sourceRefs(tx, w.org.id, [
        {
          entryId: out.run.entryId,
          sourceType: 'fx_revaluation',
          sourceId: out.run.id,
          event: 'posted',
        },
      ])
      expect(sources.get(out.run.entryId)?.label).toMatch(/^Revaluation at \d/)
      const reversal = reverseEntry(w.ctx, {
        entryId: out.run.entryId,
        on: TODAY,
        reason: 'Posted by mistake',
      })
      expect(await reason(reversal)).toBe('NOT_FOUND')
    }))
})
