import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { contextFor } from '@/test/factories'
import { companyLockKey } from '../books'
import { gate, pidOf } from '../catch-up/catch-up.committed.test-world'
import { approve, manualWorld } from '../manual/manual.test-world'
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
} from './close.test-world'
import { REOPEN_ACTION } from './status'

// Month locking on real connections (Finance slice 6 plan §5 "Lock order", §9 "Races"): a posting
// in flight finishes before a lock lands, and one that starts while a lock is landing waits and is
// then refused; two locks at once give one lock; a lock racing a reopen's approval never leaves the
// lock forward of what the reopen asked. Each test commits its own organization.

const T = { timeout: 120_000 }

/** The backend waiting on a lock `holderPid` holds (10 s at most). */
async function blockedBy(holderPid: number): Promise<number> {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ pid: number }>(sql`
      select pid from pg_stat_activity
      where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      limit 1`)
    if (rows[0]) return rows[0].pid
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

async function committed() {
  const w = (await db.transaction((tx) => closeWorld(tx))) as CloseWorld
  const ctx = {
    aisha: await contextFor(db, w.aisha.user, w.org),
    musa: await contextFor(db, w.musa.user, w.org),
    owner: await contextFor(db, w.org.owner, w.org),
  }
  return { w, ctx }
}

/** What every posting trigger asks (0103's ledger_source_open), for a day in December. */
const checkOpen = (t: Parameters<Parameters<typeof db.transaction>[0]>[0], w: CloseWorld) =>
  t.execute(
    sql`select ledger_source_open(${w.org.id}, ${w.victoria.id}, '2026-12-15', 'A receipt')`,
  )

describe('a lock and a posting at once', () => {
  it('a posting in flight finishes first; the lock lands after it commits', T, async () => {
    const { w, ctx } = await committed()
    const held = gate()
    const release = gate()
    let holderPid = 0
    const posting = db.transaction(async (t) => {
      holderPid = await pidOf(t)
      await checkOpen(t, w)
      held.open()
      await release.opened
    })
    await held.opened
    const lock = lockAs(ctx.aisha, w, DEC)
    await blockedBy(holderPid)
    release.open()
    await expect(posting).resolves.toBeUndefined()
    await expect(lock).resolves.toMatchObject({ company: { lockedThrough: DEC } })
  })

  it('a posting that starts while a lock lands waits, then is refused', T, async () => {
    const { w } = await committed()
    const held = gate()
    const release = gate()
    let holderPid = 0
    const locking = db.transaction(async (t) => {
      holderPid = await pidOf(t)
      const { lockBooksForTest } = await import('@/test/lock-books')
      await lockBooksForTest(t, w.org, w.victoria.id, DEC)
      held.open()
      await release.opened
    })
    await held.opened
    const posting = db
      .transaction((t) => checkOpen(t, w))
      .then(
        () => null,
        (e: unknown) => e,
      )
    await blockedBy(holderPid)
    release.open()
    await locking
    const refused = await posting
    expect(isGuardViolation(refused, 'ledger_source_open')).toBe(true)
  })
})

describe('two lock changes at once', () => {
  it('two locks of the same month give one lock; the other is told it is locked', T, async () => {
    const { w, ctx } = await committed()
    const results = await Promise.allSettled([lockAs(ctx.aisha, w, DEC), lockAs(ctx.musa, w, DEC)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const [failed] = results.filter((r) => r.status === 'rejected')
    expect((failed as PromiseRejectedResult).reason).toMatchObject({
      data: { reason: 'already_locked' },
    })
    expect(await lockEvents(db, w)).toHaveLength(1)
    expect(await lockedThrough(db, w)).toMatchObject({ locked: DEC })
  })

  it('a lock racing a reopen’s approval is refused, and the reopen lands', T, async () => {
    const { w, ctx } = await committed()
    await lockAs(ctx.aisha, w, DEC)
    await reopenAs(ctx.aisha, w, '2026-12-01', DEC)
    const { rows } = await db.execute<{ id: string }>(sql`select id from approval_requests
      where organization_id = ${w.org.id} and action_key = ${REOPEN_ACTION} and status = 'pending'`)
    const requestId = rows[0]?.id
    if (!requestId) throw new Error('no reopen request')
    const [approved, locked] = await Promise.allSettled([
      approve(ctx.owner, requestId),
      lockAs(ctx.musa, w, JAN, { seenLockedThrough: DEC }),
    ])
    expect(approved.status).toBe('fulfilled')
    expect(locked.status).toBe('rejected')
    expect((locked as PromiseRejectedResult).reason?.data?.reason).toMatch(
      /^(reopen_waiting|lock_changed)$/,
    )
    expect(await lockedThrough(db, w)).toMatchObject({ locked: null })
    expect((await lockEvents(db, w)).map((e) => e.kind)).toEqual(['reopened', 'locked'])
  })
})

describe('more at once', () => {
  it(
    'locking December and January together gives one lock; the other sees it changed',
    T,
    async () => {
      const { w, ctx } = await committed()
      const results = await Promise.allSettled([
        lockAs(ctx.aisha, w, DEC),
        lockAs(ctx.musa, w, JAN),
      ])
      const won = results.filter((r) => r.status === 'fulfilled')
      expect(won).toHaveLength(1)
      const [lost] = results.filter((r) => r.status === 'rejected')
      expect((lost as PromiseRejectedResult).reason?.data?.reason).toMatch(
        /^(already_locked|lock_changed)$/,
      )
      expect(await lockEvents(db, w)).toHaveLength(1)
    },
  )

  it('two sole-owner reopens at once give one reopen, never a deadlock', T, async () => {
    const { w, ctx } = await committed()
    await lockAs(ctx.aisha, w, DEC)
    await lockAs(ctx.aisha, w, JAN, { seenLockedThrough: DEC })
    const results = await Promise.allSettled([
      reopenAs(ctx.owner, w, '2027-01-01', JAN),
      reopenAs(ctx.owner, w, '2027-01-01', JAN),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const [lost] = results.filter((r) => r.status === 'rejected')
    // The second waits on the books row, then finds January open again (or the lock moved).
    expect((lost as PromiseRejectedResult).reason?.data?.reason).toMatch(
      /^(not_locked|lock_changed|reopen_waiting)$/,
    )
    expect((lost as PromiseRejectedResult).reason?.code).toBe('CONFLICT')
    expect(await lockedThrough(db, w)).toMatchObject({ locked: DEC })
    expect((await lockEvents(db, w)).map((e) => e.kind)).toEqual(['reopened', 'locked', 'locked'])
  })

  it('two reopen requests at once leave one waiting', T, async () => {
    const { w, ctx } = await committed()
    await lockAs(ctx.aisha, w, DEC)
    const results = await Promise.allSettled([
      reopenAs(ctx.aisha, w, '2026-12-01', DEC),
      reopenAs(ctx.musa, w, '2026-12-01', DEC),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const [lost] = results.filter((r) => r.status === 'rejected')
    // The books lock queues them: the second sees the first waiting (the engine's index, behind it).
    expect((lost as PromiseRejectedResult).reason?.data?.reason).toMatch(
      /^(reopen_waiting|approval_pending)$/,
    )
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from approval_requests where organization_id = ${w.org.id}
        and action_key = ${REOPEN_ACTION} and status = 'pending'`)
    expect(rows[0]?.n).toBe(1)
  })

  it('a lock while a catch-up batch holds the company is refused, then allowed', T, async () => {
    // Victoria as manualWorld leaves it: started, its catch-up not yet finished.
    const w = (await db.transaction((tx) => manualWorld(tx))) as CloseWorld
    const ctx = { aisha: await contextFor(db, w.aisha.user, w.org) }
    const held = gate()
    const release = gate()
    let holderPid = 0
    const batch = db.transaction(async (t) => {
      holderPid = await pidOf(t)
      await t.execute(sql`select pg_advisory_xact_lock(${companyLockKey(w.org.id, w.victoria.id)})`)
      held.open()
      await release.opened
    })
    await held.opened
    const lock = lockAs(ctx.aisha, w, DEC).then(
      () => null,
      (e: unknown) => e,
    )
    await blockedBy(holderPid)
    release.open()
    await batch
    expect(await lock).toMatchObject({ data: { reason: 'catching_up' } })
    await db.transaction((t) => finishCatchUp(t, w.org.id, w.victoria.id))
    await expect(lockAs(ctx.aisha, w, DEC)).resolves.toMatchObject({
      company: { lockedThrough: DEC },
    })
  })
})
