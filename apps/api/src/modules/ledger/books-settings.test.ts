import {
  addDays,
  lagosTodayIso,
  listBooksInput,
  monthEndBefore,
  START_FROZEN_MESSAGE,
  START_NOT_PAST_MESSAGE,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, booksSettings } from '@/db/schema'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import {
  BOOKS_STALE_MESSAGE,
  getBooks,
  listBooks,
  suggestedStart,
  updateBooks,
} from './books-settings'
import { ledgerWorld, START } from './ledger.test-world'

// Books settings (Finance slice 3 plan §4 `books.list`, `books.get`, `books.update`): each
// company's start date and VAT on costs, in the viewer's companies only; the start is a
// month-end before today, fixed once the opening balances are sent or the books start; a stale
// version is refused; a change is audited with before and after, and nothing changed is a no-op.

const TODAY = lagosTodayIso()
const LAST_MONTH_END = monthEndBefore(TODAY)
const page = listBooksInput.parse({})

async function world(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  const owner = await contextFor(tx, w.org.owner, w.org)
  return { ...w, owner }
}

describe('books settings', () => {
  it('lists every company by name with its state, and gets one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const list = await listBooks(w.owner, page)
      expect(list.total).toBe(2)
      expect(list.items.map((r) => [r.companyName, r.state, r.ledgerStartOn])).toEqual([
        ['Parkview Homes Ltd', 'not_started', null],
        ['Victoria Gardens Dev. Ltd', 'started', START],
      ])
      const parkview = await getBooks(w.owner, w.parkview.id)
      expect(parkview).toMatchObject({
        vatOnCosts: 'add_to_cost',
        catchUp: null,
        suggestedStartOn: LAST_MONTH_END,
        version: 1,
      })
      expect((await getBooks(w.owner, w.victoria.id)).catchUp).not.toBeNull()
    }))

  it('says when its read copied the chart template, once, so Journals can say the chart is ready', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const owner = await contextFor(tx, org.owner, org)
      const first = await listBooks(owner, page)
      const second = await listBooks(owner, page)
      expect([first.setUpNow, second.setUpNow]).toEqual([true, false])
      // The world's ledger is already set up: its lists never say so.
      const w = await world(tx)
      expect((await listBooks(w.owner, page)).setUpNow).toBe(false)
    }))

  it('sets the start and VAT on costs, audited with before and after; nothing changed is a no-op', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const done = await updateBooks(w.owner, {
        entityId: w.parkview.id,
        version: 1,
        ledgerStartOn: LAST_MONTH_END,
        vatOnCosts: 'claim_back',
      })
      expect(done).toMatchObject({
        ledgerStartOn: LAST_MONTH_END,
        vatOnCosts: 'claim_back',
        version: 2,
      })
      const same = await updateBooks(w.owner, {
        entityId: w.parkview.id,
        version: 2,
        vatOnCosts: 'claim_back',
      })
      expect(same.version).toBe(2)
      const audits = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.books.updated'),
          ),
        )
      expect(audits.map((a) => [a.targetId, a.before, a.after])).toEqual([
        [
          w.parkview.id,
          // Slice 9 (0083): the small-company setting rides along, unchanged here.
          { ledgerStartOn: null, vatOnCosts: 'add_to_cost', whtSmallCompany: false },
          { ledgerStartOn: LAST_MONTH_END, vatOnCosts: 'claim_back', whtSmallCompany: false },
        ],
      ])
    }))

  it('refuses a start that is not a month-end, or not before today, and a stale version', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = { entityId: w.parkview.id, version: 1 }
      await expect(
        updateBooks(w.owner, { ...input, ledgerStartOn: addDays(LAST_MONTH_END, -1) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: START_NOT_PAST_MESSAGE })
      const nextMonth = addDays(`${TODAY.slice(0, 8)}01`, 40).slice(0, 8)
      const thisMonthEnd = monthEndBefore(`${nextMonth}01`)
      await expect(
        updateBooks(w.owner, { ...input, ledgerStartOn: thisMonthEnd }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'start_not_past' } })
      await expect(
        updateBooks(w.owner, { ...input, version: 7, vatOnCosts: 'claim_back' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', message: BOOKS_STALE_MESSAGE })
    }))

  it('fixes the start once the opening balances are sent, and once the books start; VAT still changes', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx
        .update(booksSettings)
        .set({ ledgerStartOn: LAST_MONTH_END, openingSentAt: new Date() })
        .where(
          and(
            eq(booksSettings.organizationId, w.org.id),
            eq(booksSettings.entityId, w.parkview.id),
          ),
        )
      await expect(
        updateBooks(w.owner, {
          entityId: w.parkview.id,
          version: 1,
          ledgerStartOn: monthEndBefore(LAST_MONTH_END),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', message: START_FROZEN_MESSAGE })
      const victoria = await getBooks(w.owner, w.victoria.id)
      await expect(
        updateBooks(w.owner, {
          entityId: w.victoria.id,
          version: victoria.version,
          ledgerStartOn: monthEndBefore(START),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_started' } })
      const vat = await updateBooks(w.owner, {
        entityId: w.victoria.id,
        version: victoria.version,
        vatOnCosts: 'claim_back',
      })
      expect(vat.vatOnCosts).toBe('claim_back')
    }))

  it('keeps to the viewer’s companies and organization', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const scoped = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const ctx = await contextFor(tx, scoped.user, w.org)
      const list = await listBooks(ctx, page)
      expect(list.items.map((r) => r.entityId)).toEqual([w.parkview.id])
      expect(list.total).toBe(1)
      await expect(getBooks(ctx, w.victoria.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        updateBooks(ctx, { entityId: w.victoria.id, version: 1, vatOnCosts: 'claim_back' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const stranger = await contextFor(tx, other.owner, other)
      expect((await listBooks(stranger, page)).items).toEqual([])
      await expect(getBooks(stranger, w.parkview.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('books settings for a member limited to projects (decision 0060)', () => {
  it('lists nothing, and refuses get and update as company-level', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      const ctx = await contextFor(tx, site.user, w.org)
      expect(await listBooks(ctx, page)).toEqual({
        items: [],
        page: 1,
        pageSize: 25,
        total: 0,
        setUpNow: false,
      })
      const refusal = { code: 'FORBIDDEN', data: { reason: 'company_level_required' } }
      await expect(getBooks(ctx, w.victoria.id)).rejects.toMatchObject(refusal)
      await expect(
        updateBooks(ctx, { entityId: w.victoria.id, version: 1, vatOnCosts: 'claim_back' }),
      ).rejects.toMatchObject(refusal)
    }))
})

describe('suggested start', () => {
  it('is the month-end before the first receipt, never on or after today', () => {
    expect(suggestedStart('2026-12-03', '2026-12-24')).toBe('2026-11-30')
    expect(suggestedStart('2026-09-15', '2026-12-24')).toBe('2026-08-31')
    expect(suggestedStart(null, '2026-12-24')).toBe('2026-11-30')
    expect(suggestedStart('2026-12-24', '2026-12-01')).toBe('2026-11-30')
  })
})
