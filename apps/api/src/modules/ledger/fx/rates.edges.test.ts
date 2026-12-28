import { addDays, lagosTodayIso, saveDraftInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { openingBalanceLines, openingBalances } from '@/db/schema'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { refundsWorld } from '@/modules/payments/refunds/refunds.test-world'
import { TODAY as SALE_DAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, ledgerReady, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bankAccount, DAY, ledgerWorld, START } from '../ledger.test-world'
import { saveDraft } from '../manual/draft'
import { draftInput, manualWorld } from '../manual/manual.test-world'
import { addRateRow, rateAudits, rateRow } from './fx.test-world'
import { rateUses } from './rates-used'

// FX rates past the builder's cases (Finance slice 7 plan §5, §9; decision 0077): each kind of
// record that makes a rate used, what doesn't, the 10% guard's base, corrections, the list's
// filters, input limits, the Lagos date and the rate limits.

const T = { timeout: 120_000 }
const TODAY = lagosTodayIso()
const P = { page: 1, pageSize: 25 }

const reason = (e: unknown) => {
  const x = e as { code?: string; data?: { reason?: string }; message?: string }
  return x.code ? `${x.code}:${x.data?.reason ?? ''}` : String(x.message)
}

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const rates = clientAs(tx, aisha.user).client.accounting.fx.rates
  return { org, aisha, rates }
}

const gbp = (rate: string, date = TODAY) => ({
  currency: 'GBP' as const,
  date,
  rate,
  source: 'cbn_official' as const,
})

/** A used rate: listed as used by `usedBy`, frozen, and only withdrawable. */
async function expectUsed(
  tx: DbOrTx,
  orgId: string,
  rates: Awaited<ReturnType<typeof world>>['rates'],
  id: string,
  usedBy: RegExp,
) {
  const item = (await rates.list(P)).items.find((r) => r.id === id)
  expect(item).toMatchObject({ used: true, usedCount: 1 })
  expect(item?.usedBy).toMatch(usedBy)
  expect(await rates.correct({ id, version: 1, rate: '1' }).catch(reason)).toBe(
    'CONFLICT:rate_used',
  )
  expect(await rates.remove({ id, version: 1 }).catch(reason)).toBe('CONFLICT:rate_used')
  expect((await rateRow(tx, orgId, id))?.version).toBe(1)
  await expect(rates.withdraw({ id, version: 1, reason: 'Typed wrong' })).resolves.toMatchObject({
    withdrawn: { reason: 'Typed wrong' },
  })
}

describe('what makes a rate used', T, () => {
  it('a receipt that copied it, even one whose sale used another rate', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const id = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '2011', source: 'bank' })
      await w.record(w.tunde.user, sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '2011', source: 'bank', date: SALE_DAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      const rates = w.client(w.tunde.user).client.accounting.fx.rates
      await expectUsed(tx, w.org.id, rates, id, /^RCT-/)
    }))

  it('a refund payment that copied it', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02', { fx: '2100' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const id = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '2090', source: 'bank' })
      await w.pay(w.tunde.user, refundId, '100.00', {
        account: w.vgGbp,
        fx: { rate: '2090', source: 'bank', date: SALE_DAY },
      })
      const rates = w.client(w.tunde.user).client.accounting.fx.rates
      await expectUsed(tx, w.org.id, rates, id, /^Refund payment on SUB-/)
    }))

  it('a journal draft line that copied it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const account = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${account}`)
      const id = await addRateRow(tx, w.org, { date: DAY, rate: '1960' })
      await saveDraft(
        w.ctx.aisha,
        saveDraftInput.parse(
          draftInput(w, {
            lines: [
              {
                accountId: rows[0]?.id,
                side: 'debit',
                amount: '100.00',
                fx: { rate: '1960', source: 'cbn_official', date: DAY },
              },
            ],
          }),
        ),
      )
      const rates = clientAs(tx, w.aisha.user).client.accounting.fx.rates
      await expectUsed(tx, w.org.id, rates, id, /^A journal draft$/)
    }))

  it('an opening balance line that copied it', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const account = await bankAccount(tx, w.org, w.parkview.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${account}`)
      const [round] = await tx
        .insert(openingBalances)
        .values({
          organizationId: w.org.id,
          entityId: w.parkview.id,
          round: 1,
          createdByUserId: w.org.owner.id,
        })
        .returning()
      const id = await addRateRow(tx, w.org, { date: START, rate: '1960' })
      await tx.insert(openingBalanceLines).values({
        organizationId: w.org.id,
        entityId: w.parkview.id,
        openingId: round?.id ?? '',
        position: 1,
        accountId: rows[0]?.id ?? '',
        debit: '196000.00',
        credit: '0',
        currency: 'GBP',
        currencyAmount: '100.00',
        fxRate: '1960',
        fxRateSource: 'cbn_official',
        fxRateDate: START,
      })
      const aisha = await createMember(tx, w.org, { role: 'finance' })
      const rates = clientAs(tx, aisha.user).client.accounting.fx.rates
      await expectUsed(tx, w.org.id, rates, id, /^Opening balances · Parkview Homes Ltd$/)
    }))

  it('a revaluation input naming it, whatever the value copies', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const account = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'Wema USD',
        number: 'US64SVBKUS6S3300958879',
        currency: 'USD',
      })
      await ledgerReady(tx, w.org)
      const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${account}`)
      const id = await addRateRow(tx, w.org, { currency: 'USD', date: '2026-12-31', rate: '1400' })
      const run = await tx.execute<{ id: string }>(sql`
        insert into fx_revaluations (organization_id, entity_id, kind, revalued_on,
          posted_by_user_id)
        values (${w.org.id}, ${w.victoria.id}, 'month_end', '2026-12-31', ${w.org.owner.id})
        returning id`)
      await tx.execute(sql`
        insert into fx_revaluation_lines (organization_id, entity_id, revaluation_id, position,
          account_id, currency, collection_account_id, currency_balance, carrying_ngn, fx_rate_id,
          fx_rate, fx_rate_source, fx_rate_date, new_ngn, difference_ngn)
        values (${w.org.id}, ${w.victoria.id}, ${run.rows[0]?.id}, 1, ${rows[0]?.id}, 'USD',
          ${account}, 1, 1400, ${id}, 1400, 'cbn_official', '2026-12-31', 1400, 0)`)
      const aisha = await createMember(tx, w.org, { role: 'finance' })
      const rates = clientAs(tx, aisha.user).client.accounting.fx.rates
      await expectUsed(
        tx,
        w.org.id,
        rates,
        id,
        /^Revaluation 31 Dec 2026 · Victoria Gardens Dev\. Ltd$/,
      )
    }))

  it('not a record with another value, source, currency or day', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const near = [
        await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960.000001' }),
        await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960', source: 'bank' }),
        await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960', currency: 'USD' }),
        await addRateRow(tx, w.org, { date: addDays(SALE_DAY, -1), rate: '1960' }),
      ]
      expect((await rateUses(tx, w.org.id, near)).size).toBe(0)
    }))

  it('not another organization’s sale with the very same figures', () =>
    withRollback(async (tx) => {
      const theirs = await receiptsWorld(tx)
      await theirs.offer('A-03', theirs.chidi.id, { fx: { rate: '1960' } })
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960' })
      expect((await w.rates.list(P)).items[0]).toMatchObject({ used: false, usedCount: 0 })
      await expect(w.rates.remove({ id, version: 1 })).resolves.toBeUndefined()
    }))
})

describe('correcting', T, () => {
  it('a correction that changes nothing writes nothing, however the rate is typed', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960', note: 'Kept' })
      const out = await w.rates.correct({ id, version: 1, rate: '1960.00' })
      expect(out).toMatchObject({ version: 1, note: 'Kept' })
      expect(await rateAudits(tx, w.org.id, id)).toEqual([])
    }))

  it('keeps the note when none is sent, clears it with null', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960', note: 'Kept' })
      expect(await w.rates.correct({ id, version: 1, rate: '1961' })).toMatchObject({
        note: 'Kept',
        version: 2,
      })
      expect(await w.rates.correct({ id, version: 2, rate: '1961', note: null })).toMatchObject({
        note: null,
        version: 3,
      })
      expect((await rateAudits(tx, w.org.id, id))[1]).toMatchObject({
        before: { note: 'Kept' },
        after: { note: null },
      })
    }))

  it('asks to confirm a jump against the other rates, then takes it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { date: addDays(TODAY, -1), rate: '1000' })
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1000' })
      expect(await w.rates.correct({ id, version: 1, rate: '1100.01' }).catch(reason)).toBe(
        'CONFLICT:rate_jump',
      )
      await expect(w.rates.correct({ id, version: 1, rate: '1100' })).resolves.toMatchObject({
        version: 2,
      })
      await expect(
        w.rates.correct({ id, version: 2, rate: '5000', confirmJump: true }),
      ).resolves.toMatchObject({ rate: '5000.000000' })
    }))

  it('refuses a stale remove or withdraw, and anything on a withdrawn rate', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      expect(await w.rates.remove({ id, version: 2 }).catch(reason)).toBe('CONFLICT:stale')
      expect(await w.rates.withdraw({ id, version: 2, reason: 'Wrong' }).catch(reason)).toBe(
        'CONFLICT:stale',
      )
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Wrong' where id = ${id}`)
      expect(await w.rates.correct({ id, version: 1, rate: '1961' }).catch(reason)).toBe(
        'CONFLICT:rate_withdrawn',
      )
      expect(await w.rates.remove({ id, version: 1 }).catch(reason)).toBe('CONFLICT:rate_withdrawn')
    }))
})

describe('the jump guard’s base', T, () => {
  it('is the nearest live rate by day, CBN first on that day, skipping withdrawn ones', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const day = addDays(TODAY, -2)
      await addRateRow(tx, w.org, { date: day, rate: '1000' })
      await addRateRow(tx, w.org, { date: day, rate: '2000', source: 'bank' })
      const gone = await addRateRow(tx, w.org, { date: addDays(TODAY, -3), rate: '3000' })
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Wrong' where id = ${gone}`)
      await addRateRow(tx, w.org, { date: TODAY, rate: '4000' })
      const out = await w.rates.add(gbp('1200', addDays(TODAY, -3))).catch((e) => e)
      expect(out.data).toMatchObject({
        previous: { rate: '1000.000000', date: day },
        percent: '20',
      })
    }))

  it('compares a rate added for a past day with the later rate when that is nearer', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { date: addDays(TODAY, -30), rate: '1000' })
      await addRateRow(tx, w.org, { date: TODAY, rate: '2000' })
      const out = await w.rates.add(gbp('1050', addDays(TODAY, -1))).catch((e) => e)
      expect(out.data).toMatchObject({
        reason: 'rate_jump',
        previous: { rate: '2000.000000', date: TODAY },
      })
      expect(out.message).toContain('below the next GBP rate')
      // Nearer the earlier one, it is that one's to compare with: no jump.
      expect(await w.rates.add(gbp('1050', addDays(TODAY, -29)))).toMatchObject({
        rate: '1050.000000',
      })
    }))

  it('corrects against the nearest other rate, later ones included', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: addDays(TODAY, -1), rate: '2000' })
      await addRateRow(tx, w.org, { date: TODAY, rate: '2000' })
      await addRateRow(tx, w.org, { date: addDays(TODAY, -20), rate: '1000' })
      const out = await w.rates.correct({ id, version: 1, rate: '1050' }).catch((e) => e)
      expect(out.data).toMatchObject({ reason: 'rate_jump', previous: { date: TODAY } })
    }))
})

describe('the list', T, () => {
  it('filters by currency, source and dates, newest first, CBN before bank, in pages', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const old = await addRateRow(tx, w.org, { date: addDays(TODAY, -5), rate: '1900' })
      const bank = await addRateRow(tx, w.org, { date: TODAY, rate: '1999', source: 'bank' })
      const cbn = await addRateRow(tx, w.org, { date: TODAY, rate: '1998' })
      const usd = await addRateRow(tx, w.org, { date: TODAY, rate: '1400', currency: 'USD' })
      const ids = async (q: object) => (await w.rates.list({ ...P, ...q })).items.map((r) => r.id)
      expect(await ids({})).toEqual([cbn, bank, usd, old])
      expect(await ids({ currency: 'USD' })).toEqual([usd])
      expect(await ids({ source: 'bank' })).toEqual([bank])
      expect(await ids({ from: addDays(TODAY, -5), to: addDays(TODAY, -5) })).toEqual([old])
      const second = await w.rates.list({ page: 2, pageSize: 3 })
      expect(second).toMatchObject({ total: 4, page: 2, pageSize: 3 })
      expect(second.items.map((r) => r.id)).toEqual([old])
    }))
})

describe('what a rate accepts', T, () => {
  it.each([
    ['0'],
    ['0.000000'],
    ['-1'],
    ['1.0000001'],
    ['1e3'],
    ['1,975.00'],
    ['NaN'],
    ['1000000000000'],
    [''],
  ])('refuses the rate "%s"', (rate) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await w.rates.add(gbp(rate)).catch(reason)).toMatch(/^BAD_REQUEST/)
    }),
  )

  it.each([
    ['0.000001', '0.000001'],
    ['999999999999.999999', '999999999999.999999'],
    ['1975.123456', '1975.123456'],
  ])('keeps %s exactly', (rate, stored) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(w.rates.add(gbp(rate))).resolves.toMatchObject({ rate: stored })
    }),
  )

  it('refuses naira, another currency and an unknown source', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const bad of [{ currency: 'NGN' }, { currency: 'CHF' }, { source: 'feed' }]) {
        const call = w.rates.add({ ...gbp('10'), ...bad } as ReturnType<typeof gbp>)
        expect(await call.catch(reason)).toMatch(/^BAD_REQUEST/)
      }
    }))

  it('trims the note and the reason before counting them', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await w.rates.add({ ...gbp('10'), note: '   ' }).catch(reason)).toMatch(/^BAD_REQ/)
      expect(await w.rates.add({ ...gbp('10'), note: 'x'.repeat(201) }).catch(reason)).toMatch(
        /^BAD_REQ/,
      )
      const row = await w.rates.add({ ...gbp('10'), note: `  ${'x'.repeat(200)}  ` })
      for (const short of ['  ab  ', 'x'.repeat(301)]) {
        const call = w.rates.withdraw({ id: row.id, version: 1, reason: short })
        expect(await call.catch(reason)).toMatch(/^BAD_REQ/)
      }
    }))

  it('refuses a NUL character in a note as bad input, not a server error', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const call = w.rates.add({ ...gbp('10'), note: 'CBN\u0000site' })
      expect(await call.catch(reason)).toMatch(/^BAD_REQUEST/)
    }))
})

describe('today is the Lagos day', T, () => {
  afterEach(() => vi.useRealTimers())

  it('takes 1 Jan at 23:30 UTC on 31 Dec, and refuses 2 Jan', () =>
    withRollback(async (tx) => {
      // Faked before the client is made, so its session is as fresh as the clock says.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') })
      const w = await world(tx)
      expect(await w.rates.add(gbp('1960', '2027-01-02')).catch(reason)).toBe(
        'BAD_REQUEST:date_in_future',
      )
      await expect(w.rates.add(gbp('1960', '2027-01-01'))).resolves.toMatchObject({
        date: '2027-01-01',
      })
      expect((await w.rates.latest({})).today).toBe('2027-01-01')
    }))
})

describe('a company’s books don’t matter to the list', T, () => {
  it('lists a rate dated before any company’s books start', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      await addRateRow(tx, w.org, { date: addDays(START, -30), rate: '1900' })
      const rates = clientAs(tx, w.org.owner).client.accounting.fx.rates
      expect((await rates.list(P)).total).toBe(1)
    }))
})

describe('rate limits', T, () => {
  const id = '01900000-0000-7000-8000-000000000000'
  const limited = (tx: DbOrTx, user: Parameters<typeof clientAs>[1]) =>
    clientAs(tx, user, { rateLimit: true }).client

  it('30 rate changes a minute, shared by add, correct, remove and withdraw', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const rates = limited(tx, w.aisha.user).accounting.fx.rates
      for (let i = 0; i < 30; i++) await rates.remove({ id, version: 1 }).catch(() => {})
      for (const call of [
        () => rates.add(gbp('10')),
        () => rates.correct({ id, version: 1, rate: '1' }),
        () => rates.remove({ id, version: 1 }),
        () => rates.withdraw({ id, version: 1, reason: 'Wrong' }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
      }
      // Reading isn't a change.
      await expect(rates.latest({})).resolves.toBeDefined()
    }))

  it('120 reads a minute', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const rates = limited(tx, w.aisha.user).accounting.fx.rates
      for (let i = 0; i < 120; i++) await rates.latest({})
      await expect(rates.list(P)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))

  it('10 revaluation posts a minute', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const reval = limited(tx, w.aisha.user).accounting.fx.revaluation
      const call = () => reval.post({ entityId: id, on: '2026-12-31', digest: '1:a' })
      for (let i = 0; i < 10; i++) await call().catch(() => {})
      await expect(call()).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))
})
