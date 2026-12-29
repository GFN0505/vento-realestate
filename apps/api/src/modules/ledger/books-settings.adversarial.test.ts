import { lagosTodayIso, listBooksInput, monthEndBefore } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents, booksSettings } from '@/db/schema'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import {
  BOOKS_STALE_MESSAGE,
  getBooks,
  listBooks,
  suggestedStart,
  toBooksRow,
  updateBooks,
} from './books-settings'
import { ledgerWorld } from './ledger.test-world'

// Books settings, past the happy paths (Finance slice 3 plan §4, §5, §6): who sees which company,
// an archived company, the suggested start at month ends and leap years, how a row reads in each
// state, and two people changing one company's settings at once on real connections.

type Raw = Parameters<typeof toBooksRow>[0]

const TODAY = lagosTodayIso()
const LAST_MONTH_END = monthEndBefore(TODAY)
const page = listBooksInput.parse({})

describe('who sees which company', () => {
  it('shows nothing to a member limited to a company that is archived, and says NOT_FOUND for it', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const none = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where organization_id = ${w.org.id} and id = ${w.parkview.id}`)
      const ctx = await contextFor(tx, none.user, w.org)
      const list = await listBooks(ctx, page)
      expect([list.items, list.total]).toEqual([[], 0])
      await expect(getBooks(ctx, w.parkview.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        updateBooks(ctx, { entityId: w.parkview.id, version: 1, vatOnCosts: 'claim_back' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('leaves an archived company out of the list and refuses it by id', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const owner = await contextFor(tx, w.org.owner, w.org)
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where organization_id = ${w.org.id} and id = ${w.parkview.id}`)
      const list = await listBooks(owner, page)
      expect(list.items.map((r) => r.companyName)).toEqual(['Victoria Gardens Dev. Ltd'])
      expect(list.total).toBe(1)
      await expect(getBooks(owner, w.parkview.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('pages the list: a second page of one, and a page past the end empty', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const owner = await contextFor(tx, w.org.owner, w.org)
      const second = await listBooks(owner, { page: 2, pageSize: 1 })
      expect(second.items.map((r) => r.companyName)).toEqual(['Victoria Gardens Dev. Ltd'])
      expect(second.total).toBe(2)
      expect((await listBooks(owner, { page: 3, pageSize: 1 })).items).toEqual([])
    }))
})

describe('how a company’s books read', () => {
  it('is not started, sent or started by what the row carries, and has a catch-up only once started', () => {
    const raw: Raw = {
      entity_id: 'e',
      company_name: 'Parkview Homes Ltd',
      ledger_start_on: '2026-11-30',
      opening_sent_at: null,
      started_at: null,
      locked_through: null,
      vat_on_costs: 'add_to_cost' as const,
      wht_small_company: false,
      version: 1,
      catch_up_total: null,
      catch_up_done: 0,
      catch_up_through: null,
      catch_up_finished_at: null,
      catch_up_stopped_at: null,
      catch_up_stop: null,
      first_receipt_on: null,
      first_receipt_number: null,
    }
    const at = (v: Partial<Raw>) => toBooksRow({ ...raw, ...v }, '2026-12-24')
    expect(at({})).toMatchObject({ state: 'not_started', catchUp: null })
    expect(at({ opening_sent_at: new Date('2026-12-01T09:00:00Z') })).toMatchObject({
      state: 'sent',
      catchUp: null,
    })
    const started = at({
      started_at: '2026-12-02T09:00:00Z',
      opening_sent_at: '2026-12-01T09:00:00Z',
      catch_up_total: null,
    })
    expect(started).toMatchObject({
      state: 'started',
      catchUp: { total: 0, done: 0, finished: false, stopped: null },
    })
    expect(started.startedAt).toBe('2026-12-02T09:00:00.000Z')
  })

  it('shows a stop only when it has both its time and its reason, and finished when finished', () => {
    const base: Omit<Raw, 'catch_up_stopped_at' | 'catch_up_stop'> = {
      entity_id: 'e',
      company_name: 'X',
      ledger_start_on: '2026-11-30',
      opening_sent_at: '2026-12-01T09:00:00Z',
      started_at: '2026-12-02T09:00:00Z',
      locked_through: null,
      vat_on_costs: 'claim_back' as const,
      wht_small_company: false,
      version: 3,
      catch_up_total: 10,
      catch_up_done: 4,
      catch_up_through: '2026-12-10',
      catch_up_finished_at: null,
      first_receipt_on: '2026-12-03',
      first_receipt_number: 1,
    }
    const stop = { label: 'RCT-0004', message: 'The month is locked' }
    const stopped = toBooksRow(
      { ...base, catch_up_stopped_at: '2026-12-11T08:00:00Z', catch_up_stop: stop },
      '2026-12-24',
    )
    expect(stopped.catchUp).toEqual({
      total: 10,
      done: 4,
      through: '2026-12-10',
      finished: false,
      stopped: { at: '2026-12-11T08:00:00.000Z', ...stop },
    })
    const timeOnly = toBooksRow(
      { ...base, catch_up_stopped_at: '2026-12-11T08:00:00Z', catch_up_stop: null },
      '2026-12-24',
    )
    expect(timeOnly.catchUp?.stopped).toBeNull()
    const finished = toBooksRow(
      {
        ...base,
        catch_up_finished_at: '2026-12-12T08:00:00Z',
        catch_up_stopped_at: null,
        catch_up_stop: null,
      },
      '2026-12-24',
    )
    expect(finished.catchUp?.finished).toBe(true)
    expect(finished.firstReceiptNumber).toBe('RCT-0001')
  })
})

describe('the suggested start at the edges', () => {
  it('steps back from the first receipt across year ends, leap Februaries and month-ends', () => {
    const today = '2026-12-24'
    expect(suggestedStart('2026-01-15', today)).toBe('2025-12-31')
    expect(suggestedStart('2028-03-01', '2028-12-24')).toBe('2028-02-29')
    expect(suggestedStart('2027-03-01', '2027-12-24')).toBe('2027-02-28')
    // A receipt on a month-end is after the month-end before it.
    expect(suggestedStart('2026-03-31', today)).toBe('2026-02-28')
    expect(suggestedStart('2026-03-01', today)).toBe('2026-02-28')
  })

  it('never reaches today: a receipt in the future or on the 1st of this month still suggests last month-end', () => {
    expect(suggestedStart('2027-03-05', '2026-12-24')).toBe('2026-11-30')
    expect(suggestedStart('2026-12-01', '2026-12-24')).toBe('2026-11-30')
    expect(suggestedStart(null, '2026-12-01')).toBe('2026-11-30')
    expect(suggestedStart(null, '2027-01-01')).toBe('2026-12-31')
  })
})

describe('two people changing one company at once', () => {
  it('lets one win and tells the other someone changed it, with one audit event and one version bump', async () => {
    const w = await db.transaction((tx) => ledgerWorld(tx))
    const ctx = await contextFor(db, w.org.owner, w.org)
    const change = (values: { vatOnCosts?: 'claim_back'; ledgerStartOn?: string }) =>
      updateBooks(ctx, { entityId: w.parkview.id, version: 1, ...values }).then(
        () => 'saved' as const,
        (e: unknown) => e,
      )
    const results = await Promise.all([
      change({ vatOnCosts: 'claim_back' }),
      change({ ledgerStartOn: LAST_MONTH_END }),
    ])
    expect(results.filter((r) => r === 'saved')).toHaveLength(1)
    const lost = results.find((r) => r !== 'saved')
    expect(lost).toMatchObject({ code: 'CONFLICT', message: BOOKS_STALE_MESSAGE })
    const [row] = await db
      .select()
      .from(booksSettings)
      .where(eq(booksSettings.entityId, w.parkview.id))
    expect(row?.version).toBe(2)
    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.targetId, w.parkview.id))
    expect(audits.filter((a) => a.action === 'finance.books.updated')).toHaveLength(1)
  }, 60_000)

  it('lets one of two identical saves through and calls the other stale', async () => {
    const w = await db.transaction((tx) => ledgerWorld(tx))
    const ctx = await contextFor(db, w.org.owner, w.org)
    const input = { entityId: w.parkview.id, version: 1, vatOnCosts: 'claim_back' as const }
    const [a, b] = await Promise.allSettled([updateBooks(ctx, input), updateBooks(ctx, input)])
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled')
    expect(fulfilled).toHaveLength(1)
    const rejected = [a, b].find((r) => r.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ code: 'CONFLICT' })
  }, 60_000)
})
