import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  startBooks,
} from '@/test/factories'
import {
  auditsOf,
  closeWorld,
  DEC,
  JAN,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
  TODAY,
} from './close.test-world'
import { closeCompany } from './status'

// Lock through a month-end (Finance slice 6 plan §5 "Lock", §9 "Lock"): the event, the date and
// the audit in one transaction; one span for the months before; every refusal in the plan's
// order, with nothing written.

const T = { timeout: 60_000 }

const refusal = (reason: string, code = 'CONFLICT') => ({ code, data: { reason } })

describe('locking a month', T, () => {
  it('locks December: the event, the date and the audit, and the page reads it back', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const before = await lockedThrough(tx, w)
      const out = await lockAs(w.ctx.aisha, w, DEC)
      expect(out.notice).toBe('December 2026 locked for Victoria Gardens Dev. Ltd')
      expect(out.company).toMatchObject({
        lockedThrough: DEC,
        lockable: [JAN],
        blocked: null,
        reopenable: [{ from: '2026-12-01', label: 'December 2026' }],
        canLock: true,
        canReopen: true,
      })
      expect(out.company.history).toMatchObject([
        { kind: 'locked', by: 'Aisha Bello', span: { label: 'December 2026' }, openCount: 0 },
      ])
      const [event] = await lockEvents(tx, w)
      expect(event).toMatchObject({
        kind: 'locked',
        spanFrom: '2026-12-01',
        spanTo: DEC,
        previousThrough: null,
        through: DEC,
        reason: null,
        openCount: 0,
        checklist: expect.any(Array),
        approvalRequestId: null,
        noApprover: false,
        byUserId: w.aisha.user.id,
      })
      // What the lock saw: every R1 item, each done (keys, states, counts and amounts only).
      expect(event?.checklist).toHaveLength(11)
      const seen = (event?.checklist ?? []) as { state: string }[]
      expect(seen.map((c) => c.state)).toEqual(Array(11).fill('done'))
      // The Books settings form's version guards only that form: a lock leaves it alone.
      expect(await lockedThrough(tx, w)).toEqual({ locked: DEC, version: before?.version })
      const [audit] = await auditsOf(tx, w, 'finance.period.locked')
      expect(audit).toMatchObject({
        actorName: 'Aisha Bello',
        targetType: 'entity',
        targetId: w.victoria.id,
        before: { lockedThrough: null },
        after: { lockedThrough: DEC },
        metadata: { span: 'December 2026', openCount: 0, periodLockId: event?.id },
      })
    }))

  it('locks the months before with it, as one span the person sees', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const out = await lockAs(w.ctx.aisha, w, JAN)
      expect(out.notice).toBe('December 2026–January 2027 locked for Victoria Gardens Dev. Ltd')
      const events = await lockEvents(tx, w)
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ spanFrom: '2026-12-01', spanTo: JAN, through: JAN })
    }))

  it('locks a later month on top of the last lock, covering only the new month', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC, { reason: 'Signed off with the accountant' })
      const out = await lockAs(w.ctx.aisha, w, JAN, { seenLockedThrough: DEC })
      expect(out.notice).toBe('January 2027 locked for Victoria Gardens Dev. Ltd')
      const [latest, first] = await lockEvents(tx, w)
      expect(latest).toMatchObject({ spanFrom: '2027-01-01', previousThrough: DEC, through: JAN })
      expect(first).toMatchObject({ reason: 'Signed off with the accountant' })
      expect(out.company.lockable).toEqual([])
      expect(out.company.blocked).toBe('nothing_ended')
      expect(out.company.firstLockableOn).toBe('2027-03-01')
    }))
})

describe('what can be locked', T, () => {
  it('refuses a day that is not a month-end', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(lockAs(w.ctx.aisha, w, '2027-01-30')).rejects.toMatchObject({
        ...refusal('not_month_end', 'BAD_REQUEST'),
        message: 'Pick a month-end.',
      })
    }))

  it('refuses a month that has not ended in Lagos, and says when it can be locked', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(lockAs(w.ctx.aisha, w, '2027-02-28')).rejects.toMatchObject({
        ...refusal('month_not_ended'),
        message: "February 2027 hasn't ended yet. You can lock it from 1 Mar 2027.",
      })
    }))

  it('reads the month on the Lagos clock: 23:30 UTC on 31 Dec is already January', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const stillDecember = lagosTodayIso(new Date('2026-12-31T22:30:00Z'))
      await expect(lockAs(w.ctx.aisha, w, DEC, {}, stillDecember)).rejects.toMatchObject(
        refusal('month_not_ended'),
      )
      const january = lagosTodayIso(new Date('2026-12-31T23:30:00Z'))
      expect(january).toBe('2027-01-01')
      await expect(lockAs(w.ctx.aisha, w, DEC, {}, january)).resolves.toMatchObject({
        company: { lockedThrough: DEC },
      })
    }))

  it('refuses the start’s own month: the first month to lock is the one after it', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(lockAs(w.ctx.aisha, w, '2026-11-30')).rejects.toMatchObject({
        ...refusal('before_books'),
        message:
          "Victoria Gardens Dev. Ltd's books start on 1 Dec 2026, so December 2026 is the first month to lock.",
      })
    }))

  it('refuses a month already locked, and a lock that moved since it was seen', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      await expect(lockAs(w.ctx.musa, w, DEC, { seenLockedThrough: DEC })).rejects.toMatchObject({
        ...refusal('already_locked'),
        message: 'December 2026 is already locked for Victoria Gardens Dev. Ltd.',
      })
      await expect(lockAs(w.ctx.musa, w, JAN)).rejects.toMatchObject({
        ...refusal('lock_changed'),
        message:
          'The lock for Victoria Gardens Dev. Ltd changed while you were here. Check it and try again.',
      })
      expect(await lockEvents(tx, w)).toHaveLength(1)
    }))

  it('refuses books that have not started, wait for approval, are still posting or stopped', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const park = (more: Record<string, unknown> = {}) =>
        lockAs(w.ctx.aisha, w, DEC, { entityId: w.parkview.id, ...more })
      await expect(park()).rejects.toMatchObject({
        ...refusal('books_not_started'),
        message:
          "The books for Parkview Homes Ltd haven't started yet, so there's nothing to lock.",
      })
      await tx.execute(sql`insert into books_settings (organization_id, entity_id,
          ledger_start_on, opening_sent_at) values (${w.org.id}, ${w.parkview.id}, '2026-11-30', now())
        on conflict (organization_id, entity_id)
        do update set ledger_start_on = excluded.ledger_start_on, opening_sent_at = now()`)
      await expect(park()).rejects.toMatchObject({
        ...refusal('books_not_started'),
        message:
          'Opening balances for Parkview Homes Ltd are waiting for approval. Lock once the books start.',
      })
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      await expect(park()).rejects.toMatchObject({
        ...refusal('catching_up'),
        message:
          "Vento Real Estate is still posting records since 1 Dec 2026 for Parkview Homes Ltd. Lock once it's done.",
      })
      await tx.execute(sql`update books_settings set catch_up_started_at = now(),
          catch_up_stopped_at = now(),
          catch_up_stop = '{"source":"receipt","sourceId":"x","label":"receipt RCT-0001","code":"books_locked","message":"x"}'
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id}`)
      await expect(park()).rejects.toMatchObject(refusal('catch_up_stopped'))
      expect(await lockEvents(tx, w, w.parkview.id)).toEqual([])
    }))

  it('refuses while a reopen waits for approval', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      const company = await closeCompany(w.ctx.musa, { entityId: w.victoria.id }, TODAY)
      expect(company).toMatchObject({
        blocked: 'reopen_waiting',
        canLock: false,
        canReopen: false,
        reopenWaiting: { from: '2026-12-01', by: 'Aisha Bello' },
      })
      await expect(lockAs(w.ctx.musa, w, JAN, { seenLockedThrough: DEC })).rejects.toMatchObject({
        ...refusal('reopen_waiting'),
        message:
          'Reopening December 2026 is waiting for approval. Cancel the request to lock instead.',
      })
    }))

  it('refuses an archived company in words, and keeps its months readable', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      await tx.execute(
        sql`update entities set status = 'archived', archived_at = now() where id = ${w.victoria.id}`,
      )
      await expect(lockAs(w.ctx.aisha, w, JAN, { seenLockedThrough: DEC })).rejects.toMatchObject({
        ...refusal('entity_archived'),
        message:
          "Victoria Gardens Dev. Ltd is archived, so its months can't be locked or reopened.",
      })
      const company = await closeCompany(w.ctx.aisha, { entityId: w.victoria.id }, TODAY)
      expect(company).toMatchObject({ lockedThrough: DEC, blocked: 'archived', canLock: false })
    }))
})

describe('month locking outside the viewer’s companies', T, () => {
  it('is not found in another organization, or outside a member’s companies', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const other = await createOrganization(tx)
      const theirs = await createEntity(tx, other, { name: 'Lekki Homes Ltd' })
      const outsider = await contextFor(tx, other.owner, other)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const limited = await contextFor(tx, kemi.user, w.org)
      for (const ctx of [outsider, limited]) {
        await expect(lockAs(ctx, w, DEC)).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(closeCompany(ctx, { entityId: w.victoria.id }, TODAY)).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      // Their own company in my world is not mine to lock.
      await expect(lockAs(w.ctx.aisha, w, DEC, { entityId: theirs.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await lockEvents(tx, w)).toEqual([])
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
    }))

  it('refuses a member limited to projects at company level', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const ctx = await contextFor(tx, halima.user, w.org)
      await expect(lockAs(ctx, w, DEC)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'company_level_required' },
      })
    }))
})
