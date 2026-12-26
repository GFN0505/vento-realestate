import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { runCatchUp } from '../catch-up/run'
import { cr, DAY, dr, ledgerWorld, type TestEntry, writeEntry } from '../ledger.test-world'
import { booksWorld } from '../openings/books-start.test-world'
import { breakAccount } from '../posting.test-world'
import { parseSearch } from './journals'
import { journalWalkWorld, viewsWorld } from './views.test-world'

// Adversarial cases for the journals procedures (Finance slice 4 plan §9): scope and isolation,
// paging edges, search input, source chips and the books states.

const TIMEOUT = { timeout: 120_000 }

/** `count` balanced entries in Victoria, cycling over `days`. */
async function manyEntries(
  tx: Parameters<typeof writeEntry>[0],
  w: Awaited<ReturnType<typeof ledgerWorld>>,
  count: number,
  days: string[],
  extra: Partial<TestEntry> = {},
) {
  const a = await w.accountId('1240')
  const b = await w.accountId('3200')
  const ids: string[] = []
  for (let i = 0; i < count; i++) {
    const e = await writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      entryDate: days[i % days.length],
      lines: [dr(a, '100.00'), cr(b, '100.00')],
      ...extra,
    })
    ids.push(e.id)
  }
  return ids
}

describe('journals isolation edges', TIMEOUT, () => {
  it('keeps an archived company’s books readable, while writes to them are still refused', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      await tx.execute(sql`update entities set archived_at = now(), status = 'archived'
        where id = ${w.victoria.id}`)
      const c = clientAs(tx, w.org.owner).client
      const j = c.accounting.journals
      const list = await j.list({ entityId: w.victoria.id })
      expect(list).toMatchObject({ total: 1, books: { companyName: 'Victoria Gardens Dev. Ltd' } })
      expect(await j.get({ id: w.entryId })).toMatchObject({ id: w.entryId, lineCount: 2 })
      expect(await j.lines({ id: w.entryId })).toMatchObject({ total: 2 })
      await expect(
        c.accounting.books.update({
          entityId: w.victoria.id,
          version: 1,
          vatOnCosts: 'claim_back',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('gives the same words for an entry that is out of scope as for one that never existed', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const j = clientAs(tx, kemi.user).client.accounting.journals
      const message = async (call: Promise<unknown>) =>
        call.then(
          () => 'allowed',
          (e: { code: string; message: string }) => `${e.code} ${e.message}`,
        )
      const unknown = await message(j.get({ id: '01928f3c-0000-7000-8000-00000000abcd' }))
      expect(unknown).toContain('NOT_FOUND')
      expect(await message(j.get({ id: w.entryId }))).toBe(unknown)
      expect(await message(j.lines({ id: w.entryId, page: 500 }))).toBe(unknown)
    }))

  it('finds nothing for another company’s RCT or SUB number in a company that doesn’t hold it', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const j = clientAs(tx, kemi.user).client.accounting.journals
      for (const q of ['RCT-0002', 'SUB-0001', 'JE-0001']) {
        const out = await j.list({ entityId: w.parkview.id, q })
        expect(out, q).toMatchObject({ items: [], total: 0, notAReference: false })
        expect(out.counts.all, q).toBe(0)
      }
    }))

  it('keeps another organization’s references and counts out of my company’s search', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const mine = await createOrganization(tx)
      const company = await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })
      const j = clientAs(tx, mine.owner).client.accounting.journals
      for (const q of ['RCT-0002', 'SUB-0001', 'JE-0003', 'GRN-0001']) {
        const out = await j.list({ entityId: company.id, q })
        expect(out, q).toMatchObject({ items: [], total: 0, counts: { all: 0 } })
      }
      // And theirs still works.
      const theirs = await w.viewer(w.tunde.user).list({ entityId: w.victoria.id, q: 'JE-0003' })
      expect(theirs.total).toBe(1)
    }))
})

describe('journals paging edges', TIMEOUT, () => {
  it('pages entries tied on their date with no duplicates or gaps, in both sorts', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await manyEntries(tx, w, 23, [DAY, '2026-12-16'])
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      for (const sort of ['date', 'posted'] as const) {
        const whole = await j.list({ entityId: w.victoria.id, sort, pageSize: 100 })
        const paged: string[] = []
        for (let page = 1; page <= 5; page++) {
          const out = await j.list({ entityId: w.victoria.id, sort, pageSize: 5, page })
          expect(out.total).toBe(23)
          paged.push(...out.items.map((e) => e.number))
        }
        expect(paged, sort).toEqual(whole.items.map((e) => e.number))
        expect(new Set(paged).size, sort).toBe(23)
      }
    }))

  it('answers an empty page with the true total past the end', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const out = await j.list({ entityId: w.victoria.id, page: 10_000, pageSize: 100 })
      expect(out).toMatchObject({ items: [], total: 1, page: 10_000 })
      const lines = await j.lines({ id: w.entryId, page: 2 })
      expect(lines).toMatchObject({ items: [], total: 2, page: 2 })
    }))

  it('refuses page sizes and pages outside their limits', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const entityId = w.victoria.id
      const calls = [
        () => j.list({ entityId, pageSize: 101 }),
        () => j.list({ entityId, pageSize: 0 }),
        () => j.list({ entityId, page: 0 }),
        () => j.list({ entityId, page: 10_001 }),
        () => j.lines({ id: w.entryId, pageSize: 101 }),
        () => j.lines({ id: w.entryId, page: -1 }),
      ]
      for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('reversal links across pages', TIMEOUT, () => {
  it('names the mirror and its original when each is on its own page', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const q = { entityId: w.victoria.id, q: 'RCT-0002', pageSize: 1 }
      const [mirror] = (await j.list({ ...q, page: 1 })).items
      const [original] = (await j.list({ ...q, page: 2 })).items
      expect(mirror?.reverses).toEqual({ id: original?.id, number: 'JE-0002', on: TODAY })
      expect(original?.reversedBy).toEqual({ id: mirror?.id, number: 'JE-0004', on: TODAY })
    }))
})

describe('journals search and period input', TIMEOUT, () => {
  it('treats injection-like and wildcard text as not a reference, with nothing listed', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      for (const q of ["' OR 1=1 --", '1; drop table', '%', 'JE-1%', 'JE-1 OR 1=1', 'JE-\u00001']) {
        const out = await j.list({ entityId: w.victoria.id, q })
        expect(out, q).toMatchObject({ items: [], total: 0, notAReference: true })
      }
    }))

  it('lists everything for a blank search and refuses one over 20 characters', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      expect(await j.list({ entityId: w.victoria.id, q: '   ' })).toMatchObject({
        total: 1,
        notAReference: false,
      })
      expect(await j.list({ entityId: w.victoria.id, q: '  je-000001  ' })).toMatchObject({
        total: 1,
      })
      await expect(
        j.list({ entityId: w.victoria.id, q: `JE-${'0'.repeat(30)}1` }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('accepts a one-day period and each open-ended side, and refuses impossible dates', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const entityId = w.victoria.id
      expect((await j.list({ entityId, from: DAY, to: DAY })).total).toBe(1)
      expect((await j.list({ entityId, from: '2026-12-16' })).total).toBe(0)
      expect((await j.list({ entityId, to: '2026-12-14' })).total).toBe(0)
      for (const from of ['2027-02-29', '2026-13-01', '2026-12-1']) {
        await expect(j.list({ entityId, from }), from).rejects.toMatchObject({
          code: 'BAD_REQUEST',
        })
      }
    }))

  // `isoDate` refuses years before 1900 (Postgres has no year 0000), so the caller gets
  // BAD_REQUEST, never a server error from the query.
  it('refuses a year Postgres has no date for as a bad request', () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      for (const from of ['0000-01-01', '1899-12-31']) {
        await expect(j.list({ entityId: w.victoria.id, from }), from).rejects.toMatchObject({
          code: 'BAD_REQUEST',
        })
      }
      expect(await j.list({ entityId: w.victoria.id, from: '1900-01-01' })).toMatchObject({
        total: 1,
      })
    }))

  it('keeps the numbers of a reference within a 32-bit integer', () => {
    expect(parseSearch('JE-999999999')).toEqual({ kind: 'je', number: 999_999_999 })
    expect(parseSearch('JE-9999999999')).toEqual({ kind: 'invalid' })
  })
})

describe('journals sources and chips', TIMEOUT, () => {
  it('counts and filters every source type, wording each gone record without failing', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const kinds = [
        ['receipt', 'recorded'],
        ['receipt', 'reversed_covered'],
        ['refund', 'due'],
        ['refund_payment', 'paid'],
        ['grn', 'received'],
        ['grn', 'reversed_covered'],
        ['opening_position', 'imported'],
        ['opening_balance', 'posted'],
        ['manual_journal', 'posted'],
      ] as const
      for (const [sourceType, event] of kinds) {
        const opening = sourceType.startsWith('opening')
        await manyEntries(tx, w, 1, [opening ? '2026-11-30' : DAY], {
          sourceType,
          event,
          sourceId: randomUUID(),
        })
      }
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const all = await j.list({ entityId: w.victoria.id })
      expect(all.counts).toEqual({
        all: 9,
        receipts: 2,
        refunds: 2,
        goods: 2,
        openings: 2,
        manual: 1,
      })
      expect(all.items.every((e) => e.source.target === null)).toBe(true)
      for (const chip of ['receipts', 'refunds', 'goods', 'openings', 'manual'] as const) {
        const out = await j.list({ entityId: w.victoria.id, source: chip })
        expect(out.total, chip).toBe(chip === 'manual' ? 1 : 2)
        expect(out.counts, chip).toEqual(all.counts)
      }
      for (const e of all.items) {
        await expect(j.get({ id: e.id }), e.source.label).resolves.toMatchObject({ id: e.id })
      }
    }))
})

describe('books states on the journals list', TIMEOUT, () => {
  const status = async (w: Awaited<ReturnType<typeof booksWorld>>) =>
    (await clientAs(w.tx, w.org.owner).client.accounting.journals.list({ entityId: w.victoria.id }))
      .books

  it('goes from not started to sent, and back again when the openings are rejected', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      expect(await status(w)).toMatchObject({ state: 'not_started', catchUp: null })
      await w.setStart(w.victoria.id)
      expect(await status(w)).toMatchObject({ state: 'not_started', catchUp: null })
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '5000.00' },
      ])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      expect(await status(w)).toMatchObject({ state: 'sent', catchUp: null })
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'reject')
      expect(await status(w)).toMatchObject({ state: 'not_started', catchUp: null })
    }))

  it('says posting after approval, stopped when a record can’t post, and ready once it can', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '1000000.00', TODAY)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '5000.00' },
      ])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect(await status(w)).toMatchObject({
        state: 'posting',
        ledgerStartOn: expect.any(String),
        catchUp: { finished: false, stopped: null },
      })
      // Only tx, org and victoria are read; the two worlds differ in what `as` returns.
      await breakAccount(w as unknown as Parameters<typeof breakAccount>[0], '2200')
      await runCatchUp(tx, w.org.id, w.victoria.id)
      const stopped = await status(w)
      expect(stopped.state).toBe('stopped')
      expect(stopped.catchUp?.stopped?.label).toContain('RCT-0001')
      expect(stopped.catchUp?.stopped?.message).not.toBe('')
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = null,
        switched_off_by_user_id = null where organization_id = ${w.org.id}
        and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`update books_settings set catch_up_stopped_at = null, catch_up_stop = null
        where organization_id = ${w.org.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(await status(w)).toMatchObject({
        state: 'ready',
        catchUp: { finished: true, stopped: null },
      })
    }))
})
