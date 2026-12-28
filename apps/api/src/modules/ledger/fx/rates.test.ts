import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { addRateRow, rateAudits, rateRow } from './fx.test-world'

// The organization's FX rates over the router (Finance slice 7 plan §5 "Rates", §9 "Rates"):
// add, the 10% jump, duplicates, correct, remove and withdraw, the used rule, the list and the
// latest card, each change audited once.

const T = { timeout: 60_000 }
const TODAY = lagosTodayIso()
const YESTERDAY = addDays(TODAY, -1)

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const rates = clientAs(tx, aisha.user).client.accounting.fx.rates
  return { org, aisha, rates }
}

const reason = (e: unknown) =>
  (e as { code?: string; data?: { reason?: string } }).code +
  ':' +
  ((e as { data?: { reason?: string } }).data?.reason ?? '')

describe('adding a rate', T, () => {
  it('adds a CBN rate, audited once, and shows it on the list and the latest card', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const row = await w.rates.add({
        currency: 'GBP',
        date: TODAY,
        rate: '1960.25',
        source: 'cbn_official',
        confirmJump: false,
      })
      expect(row).toMatchObject({
        currency: 'GBP',
        date: TODAY,
        rate: '1960.250000',
        source: 'cbn_official',
        enteredBy: 'Aisha Bello',
        version: 1,
        used: false,
        usedBy: null,
        usedCount: 0,
        withdrawn: null,
      })
      const audits = await rateAudits(tx, w.org.id, row.id)
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        action: 'finance.fx_rate.added',
        metadata: { currency: 'GBP', date: TODAY, source: 'cbn_official', rate: '1960.250000' },
      })
      expect(audits[0]?.target_label).toMatch(/^CBN GBP /)
      const list = await w.rates.list({ page: 1, pageSize: 25 })
      expect(list).toMatchObject({ total: 1, items: [{ id: row.id }] })
      const latest = await w.rates.latest({})
      const gbp = latest.currencies.find((c) => c.currency === 'GBP')
      expect(gbp?.offered).toMatchObject({ id: row.id, rate: '1960.250000' })
      expect(latest.currencies.find((c) => c.currency === 'USD')?.offered).toBeNull()
    }))

  it('refuses a future date, a second live rate for the same day and source', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const base = {
        currency: 'GBP' as const,
        rate: '1960',
        source: 'cbn_official' as const,
        confirmJump: false,
      }
      expect(await w.rates.add({ ...base, date: addDays(TODAY, 1) }).catch(reason)).toBe(
        'BAD_REQUEST:date_in_future',
      )
      const first = await w.rates.add({ ...base, date: TODAY })
      const again = await w.rates.add({ ...base, date: TODAY, rate: '1961' }).catch((e) => e)
      expect(reason(again)).toBe('CONFLICT:rate_exists')
      expect(again.data.rateId).toBe(first.id)
      // A bank rate the same day is its own row.
      await expect(w.rates.add({ ...base, date: TODAY, source: 'bank' })).resolves.toMatchObject({
        source: 'bank',
      })
    }))

  it('asks to confirm a jump over 10% from the last live rate, and not at exactly 10%', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { date: addDays(TODAY, -3), rate: '1000' })
      const base = { currency: 'GBP' as const, source: 'cbn_official' as const }
      const jump = await w.rates
        .add({ ...base, date: TODAY, rate: '1100.01', confirmJump: false })
        .catch((e) => e)
      expect(reason(jump)).toBe('CONFLICT:rate_jump')
      expect(jump.data).toMatchObject({
        previous: { rate: '1000.000000', date: addDays(TODAY, -3) },
        percent: '10',
      })
      // Down by more than 10% too.
      const down = await w.rates
        .add({ ...base, date: YESTERDAY, rate: '899.99', confirmJump: false })
        .catch(reason)
      expect(down).toBe('CONFLICT:rate_jump')
      await expect(
        w.rates.add({ ...base, date: YESTERDAY, rate: '1100', confirmJump: false }),
      ).resolves.toMatchObject({ rate: '1100.000000' })
      await expect(
        w.rates.add({ ...base, date: TODAY, rate: '1300', confirmJump: true }),
      ).resolves.toMatchObject({ rate: '1300.000000' })
    }))

  it('compares a jump only with the same currency', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { currency: 'USD', date: YESTERDAY, rate: '1500' })
      await expect(
        w.rates.add({
          currency: 'GBP',
          date: TODAY,
          rate: '1960',
          source: 'cbn_official',
          confirmJump: false,
        }),
      ).resolves.toMatchObject({ currency: 'GBP' })
    }))
})

describe('correcting, removing and withdrawing', T, () => {
  it('corrects an unused rate: version moves on, before and after audited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      const out = await w.rates.correct({ id, version: 1, rate: '1962.5', note: 'Typo' })
      expect(out).toMatchObject({ rate: '1962.500000', note: 'Typo', version: 2 })
      const stale = await w.rates.correct({ id, version: 1, rate: '1963' }).catch(reason)
      expect(stale).toBe('CONFLICT:stale')
      const [audit] = await rateAudits(tx, w.org.id, id)
      expect(audit).toMatchObject({
        action: 'finance.fx_rate.corrected',
        before: { rate: '1960.000000' },
        after: { rate: '1962.500000', note: 'Typo' },
      })
    }))

  it('removes an unused rate and keeps what it was in the trail', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await w.rates.remove({ id, version: 1 })
      expect(await rateRow(tx, w.org.id, id)).toBeNull()
      const [audit] = await rateAudits(tx, w.org.id, id)
      expect(audit).toMatchObject({
        action: 'finance.fx_rate.removed',
        before: { rate: '1960.000000' },
      })
      expect(await w.rates.remove({ id, version: 1 }).catch(reason)).toBe('NOT_FOUND:')
    }))

  it('refuses to withdraw an unused rate (remove it instead)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      expect(await w.rates.withdraw({ id, version: 1, reason: 'Wrong day' }).catch(reason)).toBe(
        'CONFLICT:rate_not_used',
      )
    }))

  it('treats a rate a sale copied as used: no correct or remove, withdraw keeps it listed', () =>
    withRollback(async (tx) => {
      const r = await receiptsWorld(tx)
      const w = { org: r.org, rates: r.client(r.tunde.user).client.accounting.fx.rates }
      const id = await addRateRow(tx, w.org, { date: TODAY, rate: '1960' })
      await r.offer('A-03', r.chidi.id, { fx: { rate: '1960' } })
      const [row] = (await w.rates.list({ page: 1, pageSize: 25 })).items
      expect(row).toMatchObject({ used: true, usedCount: 1 })
      const usedBy = row?.usedBy ?? ''
      expect(usedBy).toMatch(/^SUB-/)
      expect(await w.rates.correct({ id, version: 1, rate: '1961' }).catch(reason)).toBe(
        'CONFLICT:rate_used',
      )
      expect(await w.rates.remove({ id, version: 1 }).catch(reason)).toBe('CONFLICT:rate_used')
      // The note alone can't change either: the whole row is what the record cited.
      expect(await w.rates.correct({ id, version: 1, rate: '1960', note: 'x' }).catch(reason)).toBe(
        'CONFLICT:rate_used',
      )
      const out = await w.rates.withdraw({ id, version: 1, reason: 'CBN republished it' })
      expect(out.withdrawn).toMatchObject({ by: 'Tunde Ola', reason: 'CBN republished it' })
      expect(out.version).toBe(1)
      // Gone from the live list and the latest card, still in the withdrawn list.
      expect((await w.rates.list({ page: 1, pageSize: 25 })).total).toBe(0)
      expect((await w.rates.list({ page: 1, pageSize: 25, withdrawn: true })).total).toBe(1)
      const gbp = (await w.rates.latest({})).currencies.find((c) => c.currency === 'GBP')
      expect(gbp?.offered).toBeNull()
      expect(await w.rates.withdraw({ id, version: 1, reason: 'Again' }).catch(reason)).toBe(
        'CONFLICT:rate_withdrawn',
      )
      // A replacement may now be added for the same day.
      await expect(
        w.rates.add({
          currency: 'GBP',
          date: TODAY,
          rate: '1958',
          source: 'cbn_official',
          confirmJump: false,
        }),
      ).resolves.toMatchObject({ rate: '1958.000000' })
      const audits = await rateAudits(tx, w.org.id, id)
      expect(audits.map((a) => a.action)).toEqual(['finance.fx_rate.withdrawn'])
      expect(audits[0]?.metadata).toMatchObject({ usedBy, usedCount: 1 })
    }))
})

describe('the latest card', T, () => {
  it('offers CBN over bank over manual on the latest day, with the change from a week ago', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { date: addDays(TODAY, -7), rate: '1900' })
      await addRateRow(tx, w.org, { date: TODAY, rate: '1999', source: 'manual' })
      await addRateRow(tx, w.org, { date: TODAY, rate: '1995', source: 'bank' })
      const gbp = (await w.rates.latest({})).currencies.find((c) => c.currency === 'GBP')
      expect(gbp).toMatchObject({
        offered: { rate: '1995.000000', source: 'bank', date: TODAY },
        weekAgo: '1900.000000',
        changePercent: '5.0',
      })
    }))

  it('offers nothing when the last rate is more than seven days old', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await addRateRow(tx, w.org, { date: addDays(TODAY, -8), rate: '1900' })
      const gbp = (await w.rates.latest({})).currencies.find((c) => c.currency === 'GBP')
      expect(gbp?.offered).toBeNull()
    }))
})
