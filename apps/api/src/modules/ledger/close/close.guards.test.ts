import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { guardDetail, isCheckViolation, isGuardViolation } from '@/lib/errors'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { lockBooksForTest, reopenBooksForTest } from '@/test/lock-books'
import { sourceClosedError } from '../books'
import { why } from '../ledger.raw.test-world'
import { ledgerWorld, refused, START } from '../ledger.test-world'

// Month locking's guards hit with plain SQL, the way a forgotten path would (Finance slice 6 plan
// §3, §9 "Guards"; decision 0075): the lock date moves only with a lock event written in the same
// transaction, before and after matching; events are never changed or removed; each check's
// shape; and the open-books trigger's hint carrying the date typed, so its words are the spec's.

const DEC = '2026-12-31'
const JAN = '2027-01-31'

type W = Awaited<ReturnType<typeof ledgerWorld>>

const setLock = (tx: DbOrTx, w: W, on: string | null) =>
  tx.execute(sql`update books_settings set locked_through = ${on}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

/** A lock event of `kind` from `before` to `after`, `ago` in the past (default: this transaction). */
const event = (
  tx: DbOrTx,
  w: W,
  kind: 'locked' | 'reopened',
  before: string | null,
  after: string | null,
  o: { ago?: string; from?: string; to?: string; entityId?: string } = {},
) =>
  tx.execute(sql`
    insert into period_locks (organization_id, entity_id, kind, span_from, span_to,
      previous_through, through, reason, no_approver, by_user_id, created_at)
    values (${w.org.id}, ${o.entityId ?? w.victoria.id}, ${kind}, ${o.from ?? '2026-12-01'},
      ${o.to ?? DEC}, ${before}, ${after}, ${kind === 'reopened' ? 'Missed bank charges' : null},
      ${kind === 'reopened'}, ${w.org.owner.id}, now() - ${o.ago ?? '0 seconds'}::interval)`)

const moves = (e: unknown) => isGuardViolation(e, 'books_settings_lock_moves')

describe('raw SQL: the lock date moves only with its lock event', () => {
  it('refuses a lock, and a reopen, with no event', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const forward = await refused(tx, (t) => setLock(t, w, DEC))
      expect(moves(forward), why(forward)).toBe(true)
      expect(guardDetail(forward).detail).toBe('locked')
      await lockBooksForTest(tx, w.org, w.victoria.id, DEC)
      const back = await refused(tx, (t) => setLock(t, w, null))
      expect(moves(back), why(back)).toBe(true)
      expect(guardDetail(back).detail).toBe('reopened')
    }))

  it('refuses an event from an earlier transaction, one of the wrong kind, or other dates', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const cases: [string, (t: DbOrTx) => Promise<unknown>][] = [
        ['an hour ago', (t) => event(t, w, 'locked', null, DEC, { ago: '1 hour' })],
        ['to another month', (t) => event(t, w, 'locked', null, JAN, { to: JAN })],
        [
          'another company',
          async (t) => {
            await t.execute(sql`insert into books_settings (organization_id, entity_id)
            values (${w.org.id}, ${w.parkview.id}) on conflict do nothing`)
            await event(t, w, 'locked', null, DEC, { entityId: w.parkview.id })
          },
        ],
      ]
      for (const [name, write] of cases) {
        const e = await refused(tx, async (t) => {
          await write(t)
          await setLock(t, w, DEC)
        })
        expect(moves(e), `${name}: ${why(e)}`).toBe(true)
      }
      // A reopen to December doesn't let the lock clear altogether.
      await lockBooksForTest(tx, w.org, w.victoria.id, JAN)
      const other = await refused(tx, async (t) => {
        await event(t, w, 'reopened', JAN, DEC, { from: '2027-01-01', to: JAN })
        await setLock(t, w, null)
      })
      expect(moves(other), why(other)).toBe(true)
    }))

  it('moves with a matching event in the same transaction, either way', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await event(tx, w, 'locked', null, JAN, { to: JAN })
      await setLock(tx, w, JAN)
      await event(tx, w, 'reopened', JAN, DEC, { from: '2027-01-01', to: JAN })
      await setLock(tx, w, DEC)
      await reopenBooksForTest(tx, w.org, w.victoria.id, null)
      const rows = await tx.execute<{ locked: string | null }>(sql`
        select locked_through::text as locked from books_settings
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      expect(rows.rows[0]?.locked).toBeNull()
    }))

  it('refuses a reopen whose approval is another action’s request', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, DEC)
      const journalRequest = await approvedJournalRequest(tx, w.org.id)
      const e = await refused(tx, async (t) => {
        await t.execute(sql`
          insert into period_locks (organization_id, entity_id, kind, span_from, span_to,
            previous_through, through, reason, approval_request_id, by_user_id)
          values (${w.org.id}, ${w.victoria.id}, 'reopened', '2026-12-01', ${DEC}, ${DEC}, null,
            'Missed bank charges', ${journalRequest}, ${w.org.owner.id})`)
        await setLock(t, w, null)
      })
      expect(moves(e), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('reopened')
    }))

  it('refuses a books row born locked', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createEntity(tx, w.org, { name: 'Lekki Homes Ltd' })
      const e = await refused(tx, (t) =>
        t.execute(sql`insert into books_settings (organization_id, entity_id, ledger_start_on,
            locked_through)
          values (${w.org.id}, ${other.id}, ${START}, ${DEC})`),
      )
      expect(moves(e), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('born_locked')
    }))
})

describe('raw SQL: lock events are never changed or removed', () => {
  it('refuses an update, a delete and a truncate', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, DEC)
      const writes: [string, string][] = [
        [
          'update',
          `update period_locks set reason = 'Changed' where organization_id = '${w.org.id}'`,
        ],
        ['delete', `delete from period_locks where organization_id = '${w.org.id}'`],
        ['truncate', 'truncate period_locks cascade'],
      ]
      for (const [op, statement] of writes) {
        const e = await refused(tx, (t) => t.execute(sql.raw(statement)))
        expect(isGuardViolation(e, 'period_locks_append_only'), `${op}: ${why(e)}`).toBe(true)
        expect(guardDetail(e).detail).toBe(op)
      }
    }))
})

describe('raw SQL: the shape of a lock and its events', () => {
  // Checks only: the trigger is set aside so each check is hit on its own.
  const replica = async (t: DbOrTx, write: () => Promise<unknown>) => {
    // SET LOCAL goes with the savepoint `refused` rolls back.
    await t.execute(sql`set local session_replication_role = replica`)
    await write()
  }

  it('refuses a lock date on the start, or not on a month-end', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      for (const on of [START, '2026-12-15']) {
        const e = await refused(tx, (t) => replica(t, () => setLock(t, w, on)))
        expect(isCheckViolation(e, 'books_settings_locked'), `${on}: ${why(e)}`).toBe(true)
      }
    }))

  it('refuses events with a bad span, kind, reason or count', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const bad: [string, string, (t: DbOrTx) => Promise<unknown>][] = [
        [
          'period_locks_span',
          'to before from',
          (t) => event(t, w, 'locked', null, DEC, { from: '2027-01-01', to: DEC }),
        ],
        ['period_locks_locked', 'a lock that goes back', (t) => event(t, w, 'locked', JAN, DEC)],
        [
          'period_locks_reopened',
          'a reopen that goes forward',
          (t) => event(t, w, 'reopened', DEC, JAN, { from: '2027-01-01', to: JAN }),
        ],
        [
          'period_locks_reopened',
          'a reopen with no reason',
          (t) =>
            t.execute(sql`insert into period_locks (organization_id, entity_id, kind, span_from,
              span_to, previous_through, through, by_user_id)
            values (${w.org.id}, ${w.victoria.id}, 'reopened', '2026-12-01', ${DEC}, ${DEC},
              null, ${w.org.owner.id})`),
        ],
        [
          'period_locks_open_count',
          'a negative count',
          (t) =>
            t.execute(sql`insert into period_locks (organization_id, entity_id, kind, span_from,
              span_to, previous_through, through, open_count, reason, by_user_id)
            values (${w.org.id}, ${w.victoria.id}, 'locked', '2026-12-01', ${DEC}, null, ${DEC},
              -1, 'Signed off', ${w.org.owner.id})`),
        ],
        [
          'period_locks_reason',
          'a two-letter reason',
          (t) =>
            t.execute(sql`insert into period_locks (organization_id, entity_id, kind, span_from,
              span_to, previous_through, through, reason, by_user_id)
            values (${w.org.id}, ${w.victoria.id}, 'locked', '2026-12-01', ${DEC}, null, ${DEC},
              'ok', ${w.org.owner.id})`),
        ],
        [
          'period_locks_locked',
          'open items locked with no reason',
          (t) =>
            t.execute(sql`insert into period_locks (organization_id, entity_id, kind, span_from,
              span_to, previous_through, through, open_count, by_user_id)
            values (${w.org.id}, ${w.victoria.id}, 'locked', '2026-12-01', ${DEC}, null, ${DEC},
              2, ${w.org.owner.id})`),
        ],
      ]
      for (const [check, name, write] of bad) {
        const e = await refused(tx, write)
        expect(isCheckViolation(e, check), `${name}: ${why(e)}`).toBe(true)
      }
    }))
})

describe('raw SQL: a record in a locked month', () => {
  it('is refused with the date typed in its hint, mapped to the spec’s words', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, DEC)
      const e = await refused(tx, (t) =>
        t.execute(
          sql`select ledger_source_open(${w.org.id}, ${w.victoria.id}, '2026-12-15', 'A receipt')`,
        ),
      )
      expect(isGuardViolation(e, 'ledger_source_open'), why(e)).toBe(true)
      expect(JSON.parse(guardDetail(e).hint ?? '{}')).toEqual({
        on: DEC,
        company: 'Victoria Gardens Dev. Ltd',
        date: '2026-12-15',
      })
      expect(sourceClosedError(e)?.message).toBe(
        'December 2026 is locked for Victoria Gardens Dev. Ltd. Date it in January 2027 or ask for December to be reopened.',
      )
      // The day after the lock is open.
      await tx.execute(
        sql`select ledger_source_open(${w.org.id}, ${w.victoria.id}, '2027-01-01', 'A receipt')`,
      )
    }))
})
