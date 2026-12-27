import { REOPEN_COMPANY_CHANGED_MESSAGE } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { cancelRequest, expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { approvalRequests } from '@/db/schema'
import { withRollback } from '@/test/db'
import { approve, reject } from '../manual/manual.test-world'
import {
  auditsOf,
  type CloseWorld,
  closeWorld,
  DEC,
  JAN,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
  TODAY,
} from './close.test-world'
import { closeCompany, REOPEN_ACTION } from './status'

// The life of a *Reopen a month* request (Finance slice 6 plan §2): rejected, cancelled, expired
// or stale, the lock stays where it was, nothing is recorded as a reopen, and the company is free
// again. A second request is refused while one waits.

/** Why the engine expired request `id`: the note on its `approval.expired` audit event. */
async function expiryNote(tx: DbOrTx, id: string) {
  const { rows } = await tx.execute<{ note: string | null }>(sql`
    select metadata->>'note' as note from audit_events
    where action = 'approval.expired' and metadata->>'approvalRequestId' = ${id}`)
  return rows[0]?.note
}

const T = { timeout: 60_000 }

const requests = (tx: DbOrTx, w: CloseWorld) =>
  tx
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, w.org.id),
        eq(approvalRequests.actionKey, REOPEN_ACTION),
      ),
    )
    .orderBy(approvalRequests.createdAt, approvalRequests.id)

/** December locked, and Aisha's reopen of it waiting. */
async function waiting(tx: DbOrTx) {
  const w = await closeWorld(tx)
  await lockAs(w.ctx.aisha, w, DEC)
  await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
  const [request] = await requests(tx, w)
  if (!request) throw new Error('no reopen request')
  return { w, id: request.id }
}

const lapse = (tx: DbOrTx, id: string) =>
  tx.execute(sql`update approval_requests set expires_at = now() - interval '1 hour'
    where id = ${id}`)

/** Still December, one lock event, no reopen recorded, and January can be locked. */
async function untouched(tx: DbOrTx, w: CloseWorld) {
  expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
  expect((await lockEvents(tx, w)).map((e) => e.kind)).toEqual(['locked'])
  expect(await auditsOf(tx, w, 'finance.period.reopened')).toEqual([])
  const company = await closeCompany(w.ctx.aisha, { entityId: w.victoria.id }, TODAY)
  expect(company).toMatchObject({ reopenWaiting: null, canReopen: true, blocked: null })
  await lockAs(w.ctx.aisha, w, JAN, { seenLockedThrough: DEC })
  expect(await lockedThrough(tx, w)).toMatchObject({ locked: JAN })
}

describe('a reopen that does not land', T, () => {
  it('rejected: the lock stays and the company is free again', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await reject(w.ctx.owner, id, 'The accountant has these figures')
      expect((await requests(tx, w))[0]?.status).toBe('rejected')
      await untouched(tx, w)
    }))

  it('cancelled by its maker; nobody else can cancel it', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await expect(cancelRequest(w.ctx.musa, id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await cancelRequest(w.ctx.aisha, id)
      expect((await requests(tx, w))[0]?.status).toBe('cancelled')
      await untouched(tx, w)
    }))

  it('past 7 days, not yet swept: it no longer blocks, and approving it does nothing', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await lapse(tx, id)
      await expect(approve(w.ctx.owner, id)).rejects.toMatchObject({
        data: { reason: 'approval_expired' },
      })
      await untouched(tx, w)
    }))

  it('past 7 days and swept', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await lapse(tx, id)
      await expireDue(tx, new Date(), w.org.id)
      expect((await requests(tx, w))[0]?.status).toBe('expired')
      await untouched(tx, w)
    }))

  it('can be asked again over a lapsed request nobody swept', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await lapse(tx, id)
      await reopenAs(w.ctx.musa, w, '2026-12-01', DEC)
      expect((await requests(tx, w)).map((r) => r.status).sort()).toEqual(['expired', 'pending'])
    }))
})

describe('a second request', T, () => {
  it('is refused from the maker again, and writes no second audit', () =>
    withRollback(async (tx) => {
      const { w } = await waiting(tx)
      await expect(reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)).rejects.toMatchObject({
        data: { reason: 'reopen_waiting' },
      })
      expect(await requests(tx, w)).toHaveLength(1)
      expect(await auditsOf(tx, w, 'finance.period.reopen_requested')).toHaveLength(1)
    }))

  it('a sole owner’s own reopen is refused while another waits, and theirs still lands', () =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await expect(reopenAs(w.ctx.owner, w, '2026-12-01', DEC)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reopen_waiting' },
      })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
      expect(await auditsOf(tx, w, 'finance.period.reopen_requested')).toHaveLength(1)
      await approve(w.ctx.owner, id)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
      expect((await lockEvents(tx, w)).map((e) => e.kind)).toEqual(['reopened', 'locked'])
    }))
})

describe('a reopen gone stale before approval', T, () => {
  const changes: [string, (tx: DbOrTx, w: CloseWorld) => Promise<unknown>][] = [
    [
      'the company was archived',
      (tx, w) =>
        tx.execute(
          sql`update entities set status = 'archived', archived_at = now() where id = ${w.victoria.id}`,
        ),
    ],
    [
      'the maker lost the company',
      (tx, w) =>
        tx.execute(sql`insert into member_entity_limits (organization_id, member_id, entity_id)
          values (${w.org.id}, ${w.aisha.member.id}, ${w.parkview.id})`),
    ],
    [
      'the maker became limited to projects',
      (tx, w) =>
        tx.execute(sql`insert into member_project_limits (organization_id, member_id, project_id)
          values (${w.org.id}, ${w.aisha.member.id}, ${w.project.id})`),
    ],
  ]

  it.each(changes)('expires when %s, and the lock stays', (_name, change) =>
    withRollback(async (tx) => {
      const { w, id } = await waiting(tx)
      await change(tx, w)
      const owner: ServiceContext = w.ctx.owner
      await approve(owner, id).catch(() => null)
      const [request] = await requests(tx, w)
      expect(request?.status).toBe('expired')
      expect(await expiryNote(tx, id)).toBe(REOPEN_COMPANY_CHANGED_MESSAGE)
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
      expect(await lockEvents(tx, w)).toHaveLength(1)
    }),
  )
})

describe('a refused lock', T, () => {
  it('writes no event and no audit', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(lockAs(w.ctx.aisha, w, '2027-02-28')).rejects.toBeDefined()
      expect(await lockEvents(tx, w)).toEqual([])
      expect(await auditsOf(tx, w, 'finance.period.locked')).toEqual([])
    }))
})
