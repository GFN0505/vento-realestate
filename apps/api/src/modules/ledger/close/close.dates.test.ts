import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { sourceClosedError } from '../books'
import { approve } from '../manual/manual.test-world'
import {
  type CloseWorld,
  closeWorld,
  finishCatchUp,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
} from './close.test-world'
import { REOPEN_ACTION } from './status'

// Month locking's edge dates (Finance slice 6 plan §2, §9): a leap year, a span across a year,
// the start's own month, and the first day of the next month.

const T = { timeout: 60_000 }

/** Parkview started on `on` with its catch-up done: a company whose edges sit around `on`. */
async function startedAt(tx: DbOrTx, w: CloseWorld, on: string) {
  await startBooks(tx, w.org, w.parkview.id, { startOn: on })
  await finishCatchUp(tx, w.org.id, w.parkview.id)
  return { entityId: w.parkview.id }
}

async function check(tx: DbOrTx, w: CloseWorld, on: string, entityId = w.victoria.id) {
  try {
    await tx.transaction((t) =>
      t.execute(sql`select ledger_source_open(${w.org.id}, ${entityId}, ${on}::date, 'A receipt')`),
    )
    return 'open'
  } catch (error) {
    return sourceClosedError(error)?.message
  }
}

describe('a leap year', T, () => {
  it('locks February 2028 through the 29th: the 29th is refused, 1 March is open', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const pv = await startedAt(tx, w, '2027-12-31')
      await expect(lockAs(w.ctx.aisha, w, '2028-02-28', pv, '2028-03-01')).rejects.toMatchObject({
        data: { reason: 'not_month_end' },
      })
      await expect(lockAs(w.ctx.aisha, w, '2028-02-29', pv, '2028-02-29')).rejects.toMatchObject({
        data: { reason: 'month_not_ended' },
        message: "February 2028 hasn't ended yet. You can lock it from 1 Mar 2028.",
      })
      const out = await lockAs(w.ctx.aisha, w, '2028-02-29', pv, '2028-03-01')
      expect(out.notice).toBe('January–February 2028 locked for Parkview Homes Ltd')
      expect(await check(tx, w, '2028-02-29', pv.entityId)).toBe(
        'February 2028 is locked for Parkview Homes Ltd. Date it in March or ask for February to be reopened.',
      )
      expect(await check(tx, w, '2028-03-01', pv.entityId)).toBe('open')
    }))

  it('reopening from March 2028 puts the lock back on 29 February', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const pv = await startedAt(tx, w, '2027-12-31')
      await lockAs(w.ctx.aisha, w, '2028-03-31', pv, '2028-04-01')
      await reopenAs(w.ctx.aisha, w, '2028-03-01', '2028-03-31', pv)
      const { rows } = await tx.execute<{ id: string }>(sql`select id from approval_requests
        where organization_id = ${w.org.id} and action_key = ${REOPEN_ACTION}`)
      await approve(w.ctx.owner, rows[0]?.id ?? '')
      expect(await lockedThrough(tx, w, pv.entityId)).toMatchObject({ locked: '2028-02-29' })
    }))
})

describe('around the start and the year end', T, () => {
  it('the first month to lock is exactly the one after the start, on its first possible day', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(lockAs(w.ctx.aisha, w, '2026-12-31', {}, '2026-12-31')).rejects.toMatchObject({
        data: { reason: 'month_not_ended' },
      })
      await lockAs(w.ctx.aisha, w, '2026-12-31', {}, '2027-01-01')
      expect(await lockEvents(tx, w)).toMatchObject([
        { spanFrom: '2026-12-01', spanTo: '2026-12-31' },
      ])
      expect(await check(tx, w, '2027-01-01')).toBe('open')
    }))

  it('a lock from October 2027 to February 2028 is one span across the year', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const pv = await startedAt(tx, w, '2027-09-30')
      const out = await lockAs(w.ctx.aisha, w, '2028-02-29', pv, '2028-03-01')
      expect(out.company.history.map((h) => h.span)).toEqual([
        { from: '2027-10-01', through: '2028-02-29', label: 'October 2027–February 2028' },
      ])
      expect(out.company.reopenable.map((r) => r.from)).toEqual([
        '2028-02-01',
        '2028-01-01',
        '2027-12-01',
        '2027-11-01',
        '2027-10-01',
      ])
    }))
})
