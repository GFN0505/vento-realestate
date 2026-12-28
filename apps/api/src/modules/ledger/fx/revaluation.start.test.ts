import { addDays, monthEndOf, startLockedMessage } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { setLockForTest } from '@/test/lock-books'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { ledgerOf, START } from '../posting.test-world'
import { revaluationCompanyOf } from './company'
import { ON, revaluationWorld } from './revaluation.test-world'

// The start revaluation (Finance slice 3 §12's promise, slice 7 plan §2 rule 4, §9 "Start
// revaluation"; decision 0078, owner Q5): an opening 2220 at its refund's rate and a GBP bank
// opening already at the start's closing rate. A start run moves only 2220, against 3200 Opening
// balance equity, dated the start; it is refused once any month after the start is locked.

const T = { timeout: 120_000 }

/** Openings dated the start: £1,000 owed on Adaeze's GBP sale at ₦1,960, £500 in Wema GBP at ₦1,975. */
async function openings(tx: DbOrTx) {
  const w = await revaluationWorld(tx)
  const sale = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1960' } })
  const gbp = (rate: string, amount: string) => ({
    currency: 'GBP',
    currencyAmount: amount,
    fxRate: rate,
    fxRateSource: 'cbn_official' as const,
    fxRateDate: START,
  })
  await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    entryDate: START,
    sourceType: 'opening_balance',
    lines: [
      cr(w.payable, '1960000.00', {
        ...gbp('1960', '-1000.00'),
        subscriptionId: sale,
        contactId: w.adaeze.id,
        projectId: w.vg.id,
      }),
      dr(w.gbpAccount, '987500.00', { ...gbp('1975', '500.00'), collectionAccountId: w.vgGbp }),
      dr(w.equity, '972500.00'),
    ],
  })
  const rateId = await w.rate('1975', { date: START })
  return { w, sale, rateId }
}

describe('revaluing the start', T, () => {
  it('moves only the opening 2220, against 3200, dated the start', () =>
    withRollback(async (tx) => {
      const { w, sale } = await openings(tx)
      const page = await revaluationCompanyOf(w.ctx, { entityId: w.victoria.id }, ON)
      expect(page.dates.at(-1)).toMatchObject({ on: START, kind: 'start' })
      const seen = await w.preview({ on: START, today: ON })
      expect(seen).toMatchObject({
        kind: 'start',
        blocked: null,
        changed: 1,
        net: '-15000.00',
        offsetAccount: '3200 Opening balance equity',
      })
      expect(seen.units.map((u) => [u.accountId, u.difference])).toEqual([
        [w.gbpAccount, '0.00'],
        [w.payable, '-15000.00'],
      ])
      const out = await w.revalue({ on: START, today: ON })
      expect(out.run).toMatchObject({ kind: 'start', on: START })
      const entry = (await ledgerOf(tx, w.org.id, w.victoria.id)).find(
        (e) => e.id === out.run.entryId,
      )
      expect(entry).toMatchObject({ key: 'opening_revaluation:posted', entryDate: START })
      expect(entry?.lines).toEqual(['Cr 2220 15000.00 GBP 0.00 @1975.000000', 'Dr 3200 15000.00'])
      expect(entry?.rows[0]).toMatchObject({ subscription_id: sale, contact_id: w.adaeze.id })
      // The start, once revalued, has nothing left to move.
      expect((await w.preview({ on: START, today: ON })).blocked).toBe('nothing')
    }))

  it('is refused once any month after the start is locked, in the openings’ words', () =>
    withRollback(async (tx) => {
      const { w } = await openings(tx)
      const locked = monthEndOf(addDays(START, 1))
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      const words = startLockedMessage('Victoria Gardens Dev. Ltd', locked, addDays(START, 1))
      expect(await w.preview({ on: START, today: ON })).toMatchObject({
        blocked: 'start_locked',
        message: words,
      })
      const e = await w.revalue({ on: START, today: ON }).catch((x: unknown) => x)
      expect(e).toMatchObject({ data: { reason: 'start_locked' }, message: words })
      const page = await revaluationCompanyOf(w.ctx, { entityId: w.victoria.id }, ON)
      expect(page.dates.some((d) => d.kind === 'start')).toBe(false)
    }))
})
