import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { openingBalanceLines, openingBalances } from '@/db/schema'
import { guardDetail, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { ledgerWorld, START } from '../ledger.test-world'

// 0093's locks on real connections (Finance slice 3 plan §3 "Locks", §10): an edit to a draft's
// lines and the send of that draft can't pass each other. Whichever comes second waits for the
// first to commit, and then sees what it left: a send after an edit counts the line; an edit
// after a send is refused. Two first rounds for one company can't both be born.

const T = { timeout: 120_000 }

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

/** Waits until some backend is blocked on a lock `holderPid` holds (10 s at most). */
async function waitUntilBlockedBy(holderPid: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ waiting: boolean }>(sql`
      select exists (
        select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      ) as waiting`)
    if (rows[0]?.waiting) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

async function committedDraft() {
  const w = await db.transaction((tx) => ledgerWorld(tx))
  const [round] = await db
    .insert(openingBalances)
    .values({ organizationId: w.org.id, entityId: w.parkview.id, round: 1 })
    .returning()
  const prepaid = await w.accountId('1240')
  if (!round) throw new Error('no round')
  const line = {
    organizationId: w.org.id,
    entityId: w.parkview.id,
    openingId: round.id,
    position: 1,
    accountId: prepaid,
    debit: '1000000.00',
    credit: '0',
    currency: 'NGN',
    currencyAmount: '1000000.00',
  }
  const send = (tx: DbOrTx) =>
    tx
      .update(openingBalances)
      .set({
        status: 'sent',
        sentAt: new Date(),
        sentByUserId: w.org.owner.id,
        startOn: START,
        fingerprint: 'a'.repeat(64),
        totalDebits: '1000000.00',
      })
      .where(eq(openingBalances.id, round.id))
  const lines = async () =>
    (await db.select().from(openingBalanceLines).where(eq(openingBalanceLines.openingId, round.id)))
      .length
  return { w, round, line, send, lines }
}

async function pidOf(tx: DbOrTx) {
  return (await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
}

describe('lines and send on real connections', () => {
  it(
    'make a send wait for an edit in flight, and then send the round with that line in it',
    T,
    async () => {
      const c = await committedDraft()
      const edited = gate()
      const release = gate()
      let pid = 0
      const edit = db.transaction(async (h) => {
        pid = await pidOf(h)
        await h.insert(openingBalanceLines).values(c.line)
        edited.open()
        await release.opened
      })
      await edited.opened
      let sentDone = false
      const send = c.send(db).then(() => {
        sentDone = true
      })
      await waitUntilBlockedBy(pid)
      expect(sentDone).toBe(false)
      release.open()
      await Promise.all([edit, send])
      expect(sentDone).toBe(true)
      expect(await c.lines()).toBe(1)
      const [after] = await db
        .select()
        .from(openingBalances)
        .where(eq(openingBalances.id, c.round.id))
      expect(after?.status).toBe('sent')
    },
  )

  it(
    'make an edit wait for a send in flight, and then refuse it: the round is no longer a draft',
    T,
    async () => {
      const c = await committedDraft()
      const sent = gate()
      const release = gate()
      let pid = 0
      const send = db.transaction(async (h) => {
        pid = await pidOf(h)
        await c.send(h)
        sent.open()
        await release.opened
      })
      await sent.opened
      const edit = db
        .insert(openingBalanceLines)
        .values(c.line)
        .then(
          () => undefined,
          (e: unknown) => e,
        )
      await waitUntilBlockedBy(pid)
      release.open()
      await send
      const error = await edit
      expect(isGuardViolation(error, 'opening_balance_lines_draft')).toBe(true)
      expect(guardDetail(error).detail).toBe('not_draft')
      expect(await c.lines()).toBe(0)
    },
  )

  it('let two edits to one draft run side by side without waiting on each other', T, async () => {
    const c = await committedDraft()
    const held = gate()
    const release = gate()
    const first = db.transaction(async (h) => {
      await h.insert(openingBalanceLines).values(c.line)
      held.open()
      await release.opened
    })
    await held.opened
    // FOR SHARE and FOR SHARE don't conflict: the second insert finishes while the first is open.
    await db.insert(openingBalanceLines).values({ ...c.line, position: 2 })
    release.open()
    await first
    expect(await c.lines()).toBe(2)
  })
})

describe('first rounds on real connections', () => {
  it('lets one of two simultaneous round 1 drafts for a company be born', T, async () => {
    const w = await db.transaction((tx) => ledgerWorld(tx))
    const born = () =>
      db
        .insert(openingBalances)
        .values({ organizationId: w.org.id, entityId: w.parkview.id, round: 1 })
        .then(
          () => 'born',
          (e: unknown) => e,
        )
    const results = await Promise.all([born(), born()])
    expect(results.filter((r) => r === 'born')).toHaveLength(1)
    const refused = results.find((r) => r !== 'born')
    expect(isUniqueViolation(refused)).toBe(true)
  })
})
