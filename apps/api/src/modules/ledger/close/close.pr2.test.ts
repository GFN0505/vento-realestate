import { addDays, lagosTodayIso, lockManyInput, monthName } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/client'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createPurchaseOrder,
  setOverride,
  startBooks,
} from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { clientAs } from '@/test/router-client'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { approve, postedJournal, reverseInput, sentJournal } from '../manual/manual.test-world'
import { reverseEntry } from '../manual/reverse'
import { monthEndOf } from '../posting.test-world'
import { reopenPlugin } from './approvals'
import { closeChecklistOf } from './checklist-read'
import {
  type CloseWorld,
  closeWorld,
  DEC,
  finishCatchUp,
  JAN,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
  TODAY,
} from './close.test-world'
import { lockMany } from './lock-many'
import { closeOverview } from './overview'

// Slice 6 PR 2's remaining cases (plan §9): lock many across mixed companies and against a single
// lock, a checklist that changed since it was read, the notes, *Since then*, and who sees what.

const T = { timeout: 120_000 }

const many = (companies: [string, number][], more: Record<string, unknown> = {}) =>
  lockManyInput.parse({
    through: DEC,
    companies: companies.map(([entityId, seenOpen]) => ({
      entityId,
      seenLockedThrough: null,
      seenOpen,
    })),
    ...more,
  })

async function suspense(
  w: CloseWorld & { org: CloseWorld['org'] },
  tx: typeof db,
  entityId: string,
) {
  await writeEntry(tx, w.org, {
    entityId,
    lines: [dr(await w.accountId('1240'), '10.00'), cr(await w.accountId('2290'), '10.00')],
  })
}

describe('lock many across mixed companies', T, () => {
  it('gives each its own result: locked, catching up, archived, changed, already', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const add = async (name: string) => {
        const e = await createEntity(tx, w.org, { name })
        await startBooks(tx, w.org, e.id, { startOn: '2026-11-30' })
        return e.id
      }
      const posting = await add('Ajah Homes Ltd')
      const archived = await add('Bode Homes Ltd')
      const changed = await add('Cole Homes Ltd')
      const locked = await add('Dele Homes Ltd')
      for (const id of [archived, changed, locked]) await finishCatchUp(tx, w.org.id, id)
      await tx.execute(
        sql`update entities set archived_at = now(), status = 'archived' where id = ${archived}`,
      )
      await suspense(w, tx as typeof db, changed)
      await setLockForTest(tx, w.org, locked, DEC)
      const out = await lockMany(
        w.ctx.aisha,
        many(
          [
            [posting, 0],
            [archived, 0],
            [changed, 0],
            [locked, 0],
            [w.victoria.id, 0],
            [w.victoria.id, 0],
          ],
          { reason: 'Year end' },
        ),
        TODAY,
      )
      expect(out.results.map((r) => [r.companyName, r.outcome])).toEqual([
        ['Ajah Homes Ltd', 'skipped'],
        ['Bode Homes Ltd', 'skipped'],
        ['Cole Homes Ltd', 'skipped'],
        ['Dele Homes Ltd', 'already'],
        [w.victoria.name, 'locked'],
      ])
      expect(out.results[0]?.message).toContain('still posting records')
      expect(out.results[1]?.message).toContain('is archived')
      expect(out.results[2]?.message).toBe(
        '1 item is open now, not 0. Check the list and lock again.',
      )
      expect(out.notice).toBe(`December 2026 locked for ${w.victoria.name}. 3 companies skipped`)
      expect((await lockEvents(tx, w))[0]).toMatchObject({ reason: null })
      expect(await lockEvents(tx, w, changed)).toEqual([])
    }))

  it('gives one lock and one event when a single lock runs at the same time', async () => {
    const w = (await db.transaction((t) => closeWorld(t))) as CloseWorld
    const aisha = await contextFor(db, w.aisha.user, w.org)
    const musa = await contextFor(db, w.musa.user, w.org)
    const [single, bulk] = await Promise.allSettled([
      lockAs(aisha, w, DEC),
      lockMany(musa, many([[w.victoria.id, 0]]), TODAY),
    ])
    if (bulk.status !== 'fulfilled') throw bulk.reason
    const bulkWon = bulk.value.results[0]?.outcome === 'locked'
    expect(single.status).toBe(bulkWon ? 'rejected' : 'fulfilled')
    if (!bulkWon) expect(bulk.value.results[0]?.outcome).toBe('already')
    expect(await lockEvents(db, w)).toHaveLength(1)
    expect(await lockedThrough(db, w)).toMatchObject({ locked: DEC })
  })
})

describe('a checklist that changed since it was read', T, () => {
  it('refuses the lock, even with a reason, until the person has seen the new item', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const read = await closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through: DEC })
      expect(read.open).toBe(0)
      await suspense(w, tx as typeof db, w.victoria.id)
      await expect(lockAs(w.ctx.aisha, w, DEC, { reason: 'Month end' })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'checklist_changed' },
      })
      await lockAs(w.ctx.aisha, w, DEC, {
        seenOpen: 1,
        seenItems: [{ key: 'suspense', amount: '10.00' }],
        reason: 'Month end',
      })
      const [event] = await lockEvents(tx, w)
      expect(event).toMatchObject({ openCount: 1, reason: 'Month end' })
    }))

  it('counts a pair with a hidden company as open for a member limited to one company', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(await w.accountId('1710'), '5.00', { counterpartyEntityId: w.parkview.id }),
          cr(await w.accountId('1240'), '5.00'),
        ],
      })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const ctx = await contextFor(tx, kemi.user, w.org)
      // Seen as nothing open, the unchecked pair counts: the list changed by one item.
      await expect(lockAs(ctx, w, DEC, { seenOpen: 0 })).rejects.toMatchObject({
        data: { reason: 'checklist_changed' },
        message: '1 item is open now, not 0. Check the list and lock again.',
      })
    }))
})

describe('journals waiting for approval', T, () => {
  // Journals can't be dated ahead, so "today" is just after December.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-02T10:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists a waiting journal dated the last day, not one dated the next', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await sentJournal(w, { entryOn: DEC, description: 'Last day' })
      await sentJournal(w, { entryOn: '2027-01-01', description: 'First day' })
      const at = (through: string) =>
        closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through })
      expect((await at(DEC)).waiting.map((j) => j.description)).toEqual(['Last day'])
      expect((await at(JAN)).waiting.map((j) => j.description)).toEqual(['Last day', 'First day'])
    }))

  it('lists a waiting reversal under the day it would be dated, and drops it once decided', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on: DEC }))
      const read = () => closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through: DEC })
      const { waiting } = await read()
      expect(waiting).toMatchObject([
        { kind: 'reverse', on: DEC, entryId: posted.entryId, draftId: null },
      ])
      await approve(w.ctx.musa, waiting[0]?.requestId ?? '')
      expect((await read()).waiting).toEqual([])
    }))
})

describe('late deliveries and *Since then*', T, () => {
  async function lateSite(tx: typeof db) {
    const w = await procurementWorld(tx)
    const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
      status: 'approved',
      lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
    })
    const day = lagosTodayIso(afterApproval(po))
    await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -60) })
    const month = monthEndOf(day)
    const deliver = () =>
      receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }] })
    const sinceThen = async (lockedThroughDay: string) => {
      const described = await reopenPlugin.describe(tx, await contextFor(tx, w.org.owner, w.org), {
        entityId: w.victoria.id,
        from: `${month.slice(0, 8)}01`,
        lockedThrough: lockedThroughDay,
        reason: 'Missed bank charges',
      })
      return described.summary.changes.find((c) => c.field === 'Since then')?.after
    }
    return { w, day, month, deliver, sinceThen }
  }

  it('shows *Since then* for a delivery posted inside a later locked month also reopened', () =>
    withRollback(async (tx) => {
      const x = await lateSite(tx as typeof db)
      await setLockForTest(tx, x.w.org, x.w.victoria.id, x.month)
      await x.deliver()
      // The next month is locked too: reopening from the delivery's month reopens both.
      const next = monthEndOf(addDays(x.month, 1))
      await setLockForTest(tx, x.w.org, x.w.victoria.id, next)
      expect(await x.sinceThen(next)).toEqual(
        expect.stringContaining(`1 delivery received in ${monthName(x.month)}`),
      )
    }))

  it('has no *Since then* row when nothing posted late', () =>
    withRollback(async (tx) => {
      const x = await lateSite(tx as typeof db)
      await x.deliver()
      await setLockForTest(tx, x.w.org, x.w.victoria.id, x.month)
      expect(await x.sinceThen(x.month)).toBeUndefined()
    }))
})

describe('the overview', T, () => {
  it('still offers the latest ended month after more than two years unlocked', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      // 2027-01-31 is the 25th month-end after the start.
      const out = await closeOverview(w.ctx.aisha, '2029-01-10')
      const row = out.rows.find((r) => r.entityId === w.victoria.id)
      expect(row).toMatchObject({ blocked: null, next: { through: '2028-12-31' } })
    }))

  it('shows why a company cannot lock: catching up, or a waiting reopen', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      await lockAs(w.ctx.aisha, w, DEC)
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      const out = await closeOverview(w.ctx.aisha, TODAY)
      expect(out.rows.map((r) => [r.blocked, r.next])).toEqual([
        ['posting', null],
        ['reopen_waiting', null],
      ])
      expect(out.rows[1]?.reopenWaiting).toMatchObject({ from: '2026-12-01', by: 'Aisha Bello' })
    }))
})

describe('who can read the checklist and overview', T, () => {
  it('limits an entity-limited member to their company and refuses a project-limited one', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const hers = clientAs(tx, kemi.user).client.accounting.close
      await expect(hers.checklist({ entityId: w.victoria.id, through: DEC })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const limited = clientAs(tx, halima.user).client.accounting.close
      for (const call of [
        () => limited.checklist({ entityId: w.victoria.id, through: DEC }),
        () => limited.overview({}),
        () => limited.lockMany(many([[w.victoria.id, 0]])),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
    }))

  it('is NOT_FOUND for checklist, overview and lock many with finance.close off', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.close', enabled: false })
      const close = clientAs(tx, w.aisha.user).client.accounting.close
      for (const call of [
        () => close.checklist({ entityId: w.victoria.id, through: DEC }),
        () => close.overview({}),
        () => close.lockMany(many([[w.victoria.id, 0]])),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))
})
