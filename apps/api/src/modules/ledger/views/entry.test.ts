import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { runCatchUp } from '../catch-up/run'
import { BEFORE } from '../openings/books-start.test-world'
import { postingWorld, START } from '../posting.test-world'
import { sourceRefs } from './sources'
import { reverseReceipt, viewsWorld } from './views.test-world'

// One entry (Finance slice 4 plan §9 "Journals and entry"): who posted it or "Posted
// automatically", the opening balances' approver, the reversal links and wording (mirror,
// covered, original first, and a catch-up batch that isn't), the totals, and its lines in pages.

const TIMEOUT = { timeout: 120_000 }

describe('entry detail', TIMEOUT, () => {
  it('names the poster, the opening balances’ approver, and says a catch-up entry posted automatically', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const { items } = await j.list({ entityId: w.victoria.id, sort: 'posted' })
      const [, mirror, gbp, caught, opening] = items
      expect(await j.get({ id: opening?.id ?? '' })).toMatchObject({
        number: 'JE-0001',
        entryDate: w.S,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        postedBy: 'Tunde Ola',
        approvedBy: 'Olumide Bankole',
        lineCount: 3,
        totals: { debits: '150000000.00', credits: '150000000.00' },
      })
      expect(await j.get({ id: caught?.id ?? '' })).toMatchObject({
        postedBy: null,
        approvedBy: null,
        reversedBy: { id: mirror?.id, number: 'JE-0004', on: TODAY },
        postedWithReversal: null,
      })
      expect(await j.get({ id: mirror?.id ?? '' })).toMatchObject({
        postedBy: 'Tunde Ola',
        reason: 'Wrong buyer',
        reverses: { id: caught?.id, number: 'JE-0002', on: TODAY },
        covered: null,
        postedEarlyFor: null,
      })
      expect(await j.get({ id: gbp?.id ?? '' })).toMatchObject({
        foreign: [{ currency: 'GBP', amount: '12600.00' }],
        totals: { debits: '24696000.00', credits: '24696000.00' },
      })
    }))

  it('words a reversal posted fresh with the receipt’s day and the opening entry', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const [covered] = (await j.list({ entityId: w.victoria.id })).items
      const opening = (await j.list({ entityId: w.victoria.id, q: 'JE-0001' })).items[0]
      expect(await j.get({ id: covered?.id ?? '' })).toMatchObject({
        number: 'JE-0005',
        source: { type: 'receipt', event: 'reversed_covered' },
        reverses: null,
        covered: {
          label: 'receipt RCT-0001',
          on: BEFORE,
          openingEntry: { id: opening?.id, number: 'JE-0001' },
        },
      })
    }))

  it('pages the lines in position order, with sale, buyer, project, bank account and rate', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const { items } = await j.list({ entityId: w.victoria.id, sort: 'posted' })
      const opening = items.at(-1)?.id ?? ''
      const second = await j.lines({ id: opening, pageSize: 1, page: 2 })
      expect(second).toMatchObject({ page: 2, pageSize: 1, total: 3 })
      expect(second.items.map((l) => [l.position, l.account.code, l.credit, l.memo])).toEqual([
        [2, '3200', '149000000.00', 'Difference put on opening balance equity'],
      ])
      const [held] = (await j.lines({ id: opening, page: 3, pageSize: 1 })).items
      expect(held).toMatchObject({
        account: { code: '2200', name: 'Buyer money held' },
        project: { name: 'Victoria Gardens Phase 2' },
        sale: { ref: 'SUB-0001', buyer: 'Adaeze Okonkwo', removed: false },
        contact: { name: 'Adaeze Okonkwo' },
      })
      const gbp = items.find((e) => e.number === 'JE-0003')?.id ?? ''
      const [bank] = (await j.lines({ id: gbp })).items
      expect(bank).toMatchObject({
        account: { code: '1150-01' },
        debit: '24696000.00',
        currency: 'GBP',
        currencyAmount: '12600.00',
        fx: { rate: '1960.000000', source: 'cbn_official', date: TODAY },
        bankAccount: 'Wema Bank GBP ··6819',
      })
    }))
})

describe('original first (slice 3 §5)', TIMEOUT, () => {
  it('says a live reversal posted its receipt just before it, on both entries', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '2000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await reverseReceipt(w, w.aisha.user, r.receipt.id)
      const j = clientAs(tx, w.tunde.user).client.accounting.journals
      const { items } = await j.list({ entityId: w.victoria.id, sort: 'posted' })
      const [reversal, original] = items
      expect(await j.get({ id: original?.id ?? '' })).toMatchObject({
        number: 'JE-0001',
        postedBy: null,
        postedWithReversal: { id: reversal?.id, number: 'JE-0002' },
        postedEarlyFor: null,
      })
      expect(await j.get({ id: reversal?.id ?? '' })).toMatchObject({
        number: 'JE-0002',
        postedBy: 'Tunde Ola',
        postedEarlyFor: { id: original?.id, number: 'JE-0001' },
        postedWithReversal: null,
      })
    }))

  it('doesn’t claim it for a catch-up batch posting both as System', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '2000000.00')
      await reverseReceipt(w, w.aisha.user, r.receipt.id)
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await runCatchUp(tx, w.org.id, w.victoria.id)
      const j = clientAs(tx, w.tunde.user).client.accounting.journals
      const { items } = await j.list({ entityId: w.victoria.id, sort: 'posted' })
      expect(items.map((e) => e.source.event)).toEqual(['reversed', 'recorded'])
      for (const e of items) {
        expect(await j.get({ id: e.id })).toMatchObject({
          postedBy: null,
          postedWithReversal: null,
          postedEarlyFor: null,
        })
      }
    }))
})

describe('a catch-up original reversed live later', TIMEOUT, () => {
  it('claims nothing: the two entries were posted at different moments', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '2000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      // The catch-up posts the receipt as System (JE-0001), then Tunde reverses it (JE-0002):
      // adjacent numbers, one by System and one by a person.
      await runCatchUp(tx, w.org.id, w.victoria.id)
      await reverseReceipt(w, w.aisha.user, r.receipt.id)
      const j = clientAs(tx, w.tunde.user).client.accounting.journals
      const [reversal, original] = (await j.list({ entityId: w.victoria.id, sort: 'posted' })).items
      // A test runs in one transaction, so both share now(); in the app they are two
      // transactions. Move the reversal's moment on, past the append-only guard (test DB only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update journal_entries set posted_at = posted_at + interval '2 seconds'
        where id = ${reversal?.id ?? ''}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const none = { postedWithReversal: null, postedEarlyFor: null }
      expect(await j.get({ id: original?.id ?? '' })).toMatchObject({
        number: 'JE-0001',
        postedBy: null,
        reversedBy: { id: reversal?.id, number: 'JE-0002' },
        ...none,
      })
      expect(await j.get({ id: reversal?.id ?? '' })).toMatchObject({
        number: 'JE-0002',
        postedBy: 'Tunde Ola',
        ...none,
      })
    }))
})

describe('sources that are gone', () => {
  it('words a register import its Undo removed, with no link', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const entryId = randomUUID()
      const refs = await sourceRefs(tx, w.org.id, [
        { entryId, sourceType: 'opening_position', sourceId: randomUUID(), event: 'imported' },
      ])
      expect(refs.get(entryId)).toEqual({
        type: 'opening_position',
        event: 'imported',
        label: 'Sales register import · removed by import undo',
        target: null,
      })
    }))
})
