import { lockManyInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  startBooks,
} from '@/test/factories'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { sentJournal } from '../manual/manual.test-world'
import { closeChecklistOf } from './checklist-read'
import {
  type CloseWorld,
  closeWorld,
  DEC,
  finishCatchUp,
  lockAs,
  lockEvents,
  lockedThrough,
  reopenAs,
  TODAY,
} from './close.test-world'
import { lockMany } from './lock-many'
import { closeOverview } from './overview'

// Lock many and the overview (Finance slice 6 plan §5 "Lock many", "Status"; owner Q7): each
// company locks on its own, one reason serves those with open items, a company that can't lock is
// skipped with why, one outside the member's companies is skipped without its name. The overview
// lists the member's companies with the span a lock of the latest ended month would cover.

const T = { timeout: 90_000 }

/** Lekki Homes Ltd: books started 30 Nov 2026, caught up, ₦250,000 on suspense in December. */
async function withOpenCompany(tx: DbOrTx, w: CloseWorld) {
  const lekki = await createEntity(tx, w.org, { name: 'Lekki Homes Ltd' })
  await startBooks(tx, w.org, lekki.id, { startOn: '2026-11-30' })
  await finishCatchUp(tx, w.org.id, lekki.id)
  await writeEntry(tx, w.org, {
    entityId: lekki.id,
    lines: [dr(await w.accountId('1240'), '250000.00'), cr(await w.accountId('2290'), '250000.00')],
  })
  return lekki
}

/** Each company as seen with Lekki's suspense open (the others have nothing open). */
const input = (companies: string[], more: Record<string, unknown> = {}) =>
  lockManyInput.parse({
    through: DEC,
    companies: companies.map((entityId) => ({
      entityId,
      seenLockedThrough: null,
      seenOpen: 1,
      seenItems: [{ key: 'suspense', amount: '250000.00' }],
    })),
    ...more,
  })

describe('lock many', T, () => {
  it('locks the ready company, locks the one with open items with the reason, skips the one not started', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const lekki = await withOpenCompany(tx, w)
      const out = await lockMany(
        w.ctx.aisha,
        input([w.victoria.id, lekki.id, w.parkview.id], { reason: 'Suspense cleared in January' }),
        TODAY,
      )
      expect(out.results).toEqual([
        { entityId: w.victoria.id, companyName: w.victoria.name, outcome: 'locked', message: null },
        { entityId: lekki.id, companyName: 'Lekki Homes Ltd', outcome: 'locked', message: null },
        {
          entityId: w.parkview.id,
          companyName: 'Parkview Homes Ltd',
          outcome: 'skipped',
          message:
            "The books for Parkview Homes Ltd haven't started yet, so there's nothing to lock.",
        },
      ])
      expect(out.notice).toBe('December 2026 locked for 2 companies. 1 company skipped')
      // One reason, kept only where something was open.
      expect((await lockEvents(tx, w))[0]).toMatchObject({ reason: null, openCount: 0 })
      expect((await lockEvents(tx, w, lekki.id))[0]).toMatchObject({
        reason: 'Suspense cleared in January',
        openCount: 1,
      })
    }))

  it('skips a company with open items when no reason is given, and still locks the others', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const lekki = await withOpenCompany(tx, w)
      const out = await lockMany(w.ctx.aisha, input([lekki.id, w.victoria.id]), TODAY)
      expect(out.results.map((r) => [r.companyName, r.outcome, r.message])).toEqual([
        ['Lekki Homes Ltd', 'skipped', "Say why you're locking with 1 open item."],
        [w.victoria.name, 'locked', null],
      ])
      expect(out.notice).toBe(`December 2026 locked for ${w.victoria.name}. 1 company skipped`)
      expect(await lockedThrough(tx, w, lekki.id)).toMatchObject({ locked: null })
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))

  it('reads a company already locked as already, and skips one with a waiting reopen', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      const once = await lockMany(w.ctx.musa, input([w.victoria.id]), TODAY)
      expect(once.results[0]).toMatchObject({ outcome: 'already' })
      expect(once.notice).toBe('Nothing locked for December 2026')
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      const out = await lockMany(
        w.ctx.musa,
        lockManyInput.parse({
          through: '2027-01-31',
          companies: [{ entityId: w.victoria.id, seenLockedThrough: DEC, seenOpen: 0 }],
        }),
        TODAY,
      )
      expect(out.results[0]).toMatchObject({
        outcome: 'skipped',
        message:
          'Reopening December 2026 is waiting for approval. Cancel the request to lock instead.',
      })
    }))

  it('skips a company outside the member’s companies or the organization, never naming it', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const other = await createOrganization(tx)
      const theirs = await createEntity(tx, other, { name: 'Ikoyi Towers Ltd' })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const ctx = await contextFor(tx, kemi.user, w.org)
      const out = await lockMany(ctx, input([w.victoria.id, theirs.id]), TODAY)
      for (const r of out.results) {
        expect(r).toMatchObject({
          companyName: 'A company',
          outcome: 'skipped',
          message: "You can't lock this company.",
        })
      }
      expect(await lockEvents(tx, w)).toEqual([])
    }))

  it('refuses a day that is not a month-end, and a member limited to projects', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(
        lockMany(w.ctx.aisha, input([w.victoria.id], { through: '2026-12-30' }), TODAY),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'not_month_end' } })
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      await expect(
        lockMany(await contextFor(tx, halima.user, w.org), input([w.victoria.id]), TODAY),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'company_level_required' } })
    }))
})

describe('the overview', T, () => {
  it('lists the member’s live companies with the span a lock of January would cover', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      const out = await closeOverview(w.ctx.aisha, TODAY)
      expect(out).toMatchObject({ through: '2027-01-31', label: 'January 2027' })
      expect(
        out.rows.map((r) => [r.companyName, r.lockedThrough, r.blocked, r.next?.label ?? null]),
      ).toEqual([
        ['Parkview Homes Ltd', null, 'not_started', null],
        [w.victoria.name, DEC, null, 'January 2027'],
      ])
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const hers = await closeOverview(await contextFor(tx, kemi.user, w.org), TODAY)
      expect(hers.rows.map((r) => r.entityId)).toEqual([w.parkview.id])
    }))
})

describe('the checklist’s notes', T, () => {
  it('lists a journal waiting for approval dated in the month', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      const list = await closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through: DEC })
      expect(list.waiting).toEqual([
        {
          kind: 'post',
          on: '2026-12-15',
          description: 'Prepaid site insurance',
          requestId,
          draftId: draft.id,
          entryId: null,
        },
      ])
      expect(list.waitingMore).toBe(0)
      // A lock doesn't cancel it (owner Q4), and once December is locked January's list leaves it.
      await lockAs(w.ctx.aisha, w, DEC)
      const jan = await closeChecklistOf(w.ctx.aisha, {
        entityId: w.victoria.id,
        through: '2027-01-31',
      })
      expect(jan.waiting).toEqual([])
    }))
})

describe('what the person saw', T, () => {
  it('refuses a lock when an open amount moved since the list was read, even with the count the same', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const lekki = await withOpenCompany(tx, w)
      const seenAt = (amount: string) =>
        lockManyInput.parse({
          through: DEC,
          reason: 'Suspense cleared in January',
          companies: [
            {
              entityId: lekki.id,
              seenLockedThrough: null,
              seenOpen: 1,
              seenItems: [{ key: 'suspense', amount }],
            },
          ],
        })
      const moved = await lockMany(w.ctx.aisha, seenAt('249999.99'), TODAY)
      expect(moved.results[0]).toMatchObject({
        outcome: 'skipped',
        message: 'The open items changed since you looked. Check the list and lock again.',
      })
      const none = await lockMany(
        w.ctx.aisha,
        lockManyInput.parse({
          through: DEC,
          reason: 'Suspense cleared in January',
          companies: [{ entityId: lekki.id, seenLockedThrough: null, seenOpen: 1 }],
        }),
        TODAY,
      )
      expect(none.results[0]).toMatchObject({ outcome: 'skipped' })
      expect((await lockMany(w.ctx.aisha, seenAt('250000.00'), TODAY)).results[0]).toMatchObject({
        outcome: 'locked',
      })
    }))

  it('reports a company already locked as already, before asking for a reason or the list', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const lekki = await withOpenCompany(tx, w)
      await lockMany(
        w.ctx.aisha,
        input([lekki.id], { reason: 'Suspense cleared in January' }),
        TODAY,
      )
      // No reason and nothing seen: still `already`, not `reason_required` or `checklist_changed`.
      const again = await lockMany(
        w.ctx.musa,
        lockManyInput.parse({
          through: DEC,
          companies: [{ entityId: lekki.id, seenLockedThrough: null, seenOpen: 0 }],
        }),
        TODAY,
      )
      expect(again.results[0]).toMatchObject({ outcome: 'already' })
    }))
})

describe('a checklist on or before the start', T, () => {
  it('is refused with before_books', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(
        closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through: '2026-11-30' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'before_books' } })
    }))
})
