import { addDays, fxDayText, ratesMissingMessage, revaluationCheckText } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { isForeignKeyViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { closeChecklistOf } from '../close/checklist-read'
import { cr, dr, refused, writeEntry } from '../ledger.test-world'
import { collectionAccountBalances, readCashTile } from '../views/balances'
import {
  inputsOf,
  NEXT,
  ON,
  type RevaluationWorld,
  revaluationWorld,
} from './revaluation.test-world'

// The close checklist's revaluation item and the bank balances' wording (Finance slice 7 plan §5
// "Close checklist", "Bank balances", §9; decisions 0076 and 0078).

const T = { timeout: 120_000 }

async function received(tx: DbOrTx) {
  const w = await revaluationWorld(tx)
  const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
  await w.record(w.tunde.user, sale, '12600.00', w.gbp('1960'))
  return { w, sale }
}

const revaluationItem = async (tx: DbOrTx, w: RevaluationWorld, through = ON) => {
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const list = await closeChecklistOf(ctx, { entityId: w.victoria.id, through })
  return {
    item: list.items.find((i) => i.key === 'revaluation'),
    keys: list.items.map((i) => i.key),
  }
}

describe('the checklist’s revaluation item', T, () => {
  it('sits after suspense and goods unbilled, and is done with no foreign balances', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const { item, keys } = await revaluationItem(tx, w)
      // Slice 8 puts goods received over 60 days ago between suspense and revaluation (plan §5),
      // and slice 10 WHT ready to remit after it.
      expect(keys.indexOf('revaluation')).toBe(keys.indexOf('wht_to_remit') + 1)
      expect(keys.indexOf('wht_to_remit')).toBe(keys.indexOf('goods_unbilled') + 1)
      expect(keys.indexOf('goods_unbilled')).toBe(keys.indexOf('suspense') + 1)
      expect(item).toMatchObject({
        state: 'done',
        title: 'Revaluation',
        count: 0,
        detail: revaluationCheckText({
          through: ON,
          units: 0,
          changed: 0,
          net: '0.00',
          missing: [],
        }),
        link: { kind: 'revaluation', entityId: w.victoria.id, on: ON },
      })
    }))

  it('asks for the rate when a currency with a balance has none', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      const { item } = await revaluationItem(tx, w)
      expect(item).toMatchObject({
        state: 'open',
        count: 1,
        amount: null,
        detail: ratesMissingMessage(['GBP'], ON),
        rows: [],
      })
    }))

  it('is open with what would move, then done once the run posts it', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await w.rate('1975')
      const { item } = await revaluationItem(tx, w)
      expect(item).toMatchObject({
        state: 'open',
        count: 1,
        amount: '189000.00',
        detail: `1 foreign balance isn't at the ${fxDayText(ON)} rate · net gain ₦189,000.00`,
        rows: [{ amount: '189000.00', subscriptionId: null }],
        more: 0,
      })
      expect(item?.rows[0]?.label).toMatch(/^1150-\d+ /)
      await w.revalue()
      expect((await revaluationItem(tx, w)).item).toMatchObject({ state: 'done', count: 0 })
    }))

  it('reads the rate the run used, even a picked one the offered rate would differ from', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await w.rate('1975')
      const bank = await w.rate('1980', { source: 'bank' })
      await w.revalue({ rates: [{ currency: 'GBP', rateId: bank }] })
      expect((await revaluationItem(tx, w)).item?.state).toBe('done')
    }))

  it('checks a span at its last day only', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await w.rate('1990', { date: NEXT })
      await w.revalue({ on: NEXT })
      // Through NEXT the span covers this month too, which was never revalued: only NEXT counts.
      expect((await revaluationItem(tx, w, NEXT)).item?.state).toBe('done')
      expect((await revaluationItem(tx, w, ON)).item?.state).toBe('open')
    }))
})

describe('bank balances once revalued', T, () => {
  it('names the day it was revalued, and money booked after it', () =>
    withRollback(async (tx) => {
      const { w, sale } = await received(tx)
      const read = async (on: string) => {
        const out = await collectionAccountBalances(w.ctx, [w.vgGbp], on)
        return out.items[0]
      }
      expect(await read(ON)).toMatchObject({ revaluedOn: null, laterBooked: false })
      await w.rate('1975')
      await w.revalue()
      expect(await read(ON)).toMatchObject({
        balance: { ngn: '24885000.00', currency: { code: 'GBP', amount: '12600.00' } },
        revaluedOn: ON,
        laterBooked: false,
      })
      // A day before the run's: never revalued yet as at then.
      expect((await read(addDays(ON, -1)))?.revaluedOn).toBeNull()
      // Money in after the run's day: at booked rates since, until the next run.
      const suspense = await w.accountId('2290')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: addDays(ON, 3),
        lines: [
          dr(w.gbpAccount, '197500.00', {
            currency: 'GBP',
            currencyAmount: '100.00',
            fxRate: '1975',
            fxRateSource: 'cbn_official',
            fxRateDate: ON,
            collectionAccountId: w.vgGbp,
          }),
          cr(suspense, '197500.00'),
        ],
      })
      expect(await read(NEXT)).toMatchObject({ revaluedOn: ON, laterBooked: true })
      await w.rate('1990', { date: NEXT })
      await w.revalue({ on: NEXT })
      expect(await read(NEXT)).toMatchObject({ revaluedOn: NEXT, laterBooked: false })
      void sale
    }))

  it('says so on Cash’s foreign line and through the procedure', () =>
    withRollback(async (tx) => {
      const { w } = await received(tx)
      await w.rate('1975')
      await w.revalue()
      const tile = await readCashTile(w.ctx, { on: ON })
      expect(tile?.byCurrency).toEqual([
        { currency: 'GBP', amount: '12600.00', revaluedOn: ON, laterBooked: false },
      ])
      const out = await clientAs(tx, w.tunde.user).client.finance.collectionAccounts.balances({
        ids: [w.vgGbp, w.wema],
      })
      const byId = new Map(out.items.map((i) => [i.collectionAccountId, i]))
      expect(byId.get(w.vgGbp)).toMatchObject({ laterBooked: false })
      expect(byId.get(w.wema)).toMatchObject({ revaluedOn: null, laterBooked: false })
    }))
})

describe('the account’s run and money after it (fix pass)', T, () => {
  const gbpLine = (w: RevaluationWorld & { suspenseId: string }, on: string) =>
    writeEntry(w.tx, w.org, {
      entityId: w.victoria.id,
      entryDate: on,
      lines: [
        dr(w.gbpAccount, '197500.00', {
          currency: 'GBP',
          currencyAmount: '100.00',
          fxRate: '1975',
          fxRateSource: 'cbn_official',
          fxRateDate: on,
          collectionAccountId: w.vgGbp,
        }),
        cr(w.suspenseId, '197500.00'),
      ],
    })

  it('counts a run that found the account already at the rate', () =>
    withRollback(async (tx) => {
      const w0 = await revaluationWorld(tx)
      const w = { ...w0, suspenseId: await w0.accountId('2290') }
      const pound = await w.offer('A-03', w.chidi.id, { fx: { rate: '1975' } })
      await w.record(w.tunde.user, pound, '1000.00', w.gbp('1975'))
      const dollar = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1400', currency: 'USD' } })
      await w.record(w.tunde.user, dollar, '1000.00', {
        currency: 'USD',
        account: w.vgUsd,
        method: 'foreign_transfer',
        fx: { rate: '1400', source: 'cbn_official', date: TODAY },
      })
      await w.rate('1975')
      await w.rate('1390', { currency: 'USD' })
      const out = await w.revalue()
      // The GBP account was already at ₦1,975: stored as a unit, no line posted on it.
      const inputs = await inputsOf(tx, w.org.id, out.run.id)
      expect(inputs.find((i) => i.collection_account_id === w.vgGbp)?.difference_ngn).toBe('0.00')
      const read = await collectionAccountBalances(w.ctx, [w.vgGbp], ON)
      expect(read.items[0]).toMatchObject({ revaluedOn: ON, laterBooked: false })
      expect(out.run.changed).toBe(1)
    }))

  it('counts money dated on the run’s day but recorded after it as later money', () =>
    withRollback(async (tx) => {
      const w0 = await revaluationWorld(tx)
      const w = { ...w0, suspenseId: await w0.accountId('2290') }
      const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      await w.record(w.tunde.user, sale, '12600.00', w.gbp('1960'))
      await w.rate('1975')
      await w.revalue()
      const read = async () => (await collectionAccountBalances(w.ctx, [w.vgGbp], ON)).items[0]
      expect(await read()).toMatchObject({ revaluedOn: ON, laterBooked: false })
      await gbpLine(w, ON)
      expect(await read()).toMatchObject({ revaluedOn: ON, laterBooked: true })
    }))

  it('refuses a naira line on a GBP bank account (journal_lines_bank_fk)', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const suspense = await w.accountId('2290')
      const e = await refused(tx, (t) =>
        writeEntry(t, w.org, {
          entityId: w.victoria.id,
          lines: [
            dr(w.gbpAccount, '1000.00', { collectionAccountId: w.vgGbp }),
            cr(suspense, '1000.00'),
          ],
        }),
      )
      expect(isForeignKeyViolation(e, 'journal_lines_bank_fk')).toBe(true)
    }))
})
