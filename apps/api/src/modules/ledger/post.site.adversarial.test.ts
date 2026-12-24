import { addDays, Decimal, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { booksSettings } from '@/db/schema'
import { reverseGoods } from '@/modules/projects/goods.service'
import {
  afterApproval,
  type ProcurementWorld,
  procurementWorld,
  receive,
} from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createOrganization,
  createPurchaseOrder,
  ledgerReady,
  startBooks,
} from '@/test/factories'
import { ledgerOf, ledgerRowCount, monthEndOf } from './posting.test-world'

// Goods received, adversarially (Finance slice 2 plan §2, §9; decision 0063, owner Q4): phases
// that merge, lines worth nothing, another company's project, a reversal after a lock, a
// delivery dated before the start that syncs after the openings were sent, and the books' states
// around them. Through the real goods service.

type World = ProcurementWorld
const Q = 'Entered on the wrong PO'

async function lockedThrough(w: World, entityId: string, day: string | null) {
  await w.tx.execute(sql`update books_settings set locked_through = ${day}
    where organization_id = ${w.org.id} and entity_id = ${entityId}`)
}

async function description(w: World, entryId: string) {
  const r = await w.tx.execute<{ description: string }>(
    sql`select description from journal_entries where id = ${entryId}`,
  )
  return r.rows[0]?.description ?? ''
}

const net = (rows: { debit: string; credit: string }[]) =>
  rows.reduce((t, r) => t.plus(r.debit).minus(r.credit), new Decimal(0)).toFixed(2)

describe('goods received: phases and amounts', () => {
  it('merges the lines of one phase, keeps phases apart, and Cr 2120 equals the stored line values', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [
          { phase: 'substructure', quantity: '2000', rate: '9800' },
          { phase: 'substructure', description: 'Binding wire', quantity: '7', rate: '1234.57' },
          { phase: 'superstructure', description: 'Blocks', quantity: '500', rate: '1200' },
          { phase: 'finishing', description: 'Paint', quantity: '3', rate: '333.33' },
        ],
      })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -30) })
      const out = await receive(w, po, {
        lines: [
          { poLineId: po.lines[0]?.id ?? '', accepted: '1200' },
          { poLineId: po.lines[1]?.id ?? '', accepted: '3' },
          { poLineId: po.lines[2]?.id ?? '', accepted: '500' },
          { poLineId: po.lines[3]?.id ?? '', accepted: '2' },
        ],
      })
      const [entry, ...rest] = await ledgerOf(tx, w.org.id)
      expect(rest).toEqual([])
      // 11,760,000 + 3 × 1,234.57 = 11,763,703.71 on substructure; 600,000; 666.66.
      expect(entry?.lines).toEqual([
        'Dr 1420 11763703.71',
        'Dr 1420 600000.00',
        'Dr 1420 666.66',
        'Cr 2120 12364370.37',
      ])
      const phases = new Set(entry?.rows.filter((r) => r.code === '1420').map((r) => r.project_id))
      expect([...phases]).toEqual([w.vg.id])
      const stored = await tx.execute<{ v: string }>(
        sql`select sum(value)::text as v from goods_receipt_lines where receipt_id = ${out.receipt.id}`,
      )
      expect(stored.rows[0]?.v).toBe('12364370.37')
      expect(net(entry?.rows ?? [])).toBe('0.00')
    }))

  it('leaves a zero line out of the entry and still reverses to a two-line mirror', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [
          { phase: 'substructure', quantity: '2000', rate: '9800' },
          { phase: 'superstructure', description: 'Blocks', quantity: '500', rate: '1200' },
        ],
      })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -30) })
      const out = await receive(w, po, {
        lines: [
          {
            poLineId: po.lines[0]?.id ?? '',
            accepted: '0',
            rejected: '50',
            rejectReason: 'damaged',
          },
          { poLineId: po.lines[1]?.id ?? '', accepted: '500' },
        ],
      })
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: Q })
      const [received, reversed] = await ledgerOf(tx, w.org.id)
      expect(received?.lines).toEqual(['Dr 1420 600000.00', 'Cr 2120 600000.00'])
      expect(reversed).toMatchObject({
        key: 'grn:reversed',
        reverses: received?.id,
        lines: ['Cr 1420 600000.00', 'Dr 2120 600000.00'],
      })
    }))
})

describe('goods received: company and organization scope', () => {
  it('posts a Parkview delivery only in Parkview, and nothing while Parkview’s books haven’t started', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(lagosTodayIso(), -30) })
      const po = await createPurchaseOrder(tx, w.org, w.pv, w.bua, { status: 'approved' })
      await receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }] })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      await startBooks(tx, w.org, w.parkview.id, { startOn: addDays(lagosTodayIso(), -30) })
      await receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '10' }] })
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => [e.entityId, e.number, e.key])).toEqual([
        [w.parkview.id, 1, 'grn:received'],
      ])
      expect(entries[0]?.rows.every((r) => r.project_id === w.pv.id)).toBe(true)
    }))

  it('refuses another organization’s reversal with NOT_FOUND and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await startBooks(tx, w.org, w.victoria.id, {
        startOn: addDays(lagosTodayIso(afterApproval(po)), -30),
      })
      const out = await receive(w, po)
      const stranger = await createOrganization(tx)
      const ctx = await contextFor(tx, stranger.owner, stranger)
      await expect(reverseGoods(ctx, { id: out.receipt.id, reason: Q })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual(['grn:received'])
    }))
})

describe('goods received: dates and the books’ state', () => {
  it('a reversal after a lock mirrors the entry on the first open day, saying why, and balances', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -60) })
      const out = await receive(w, po)
      await lockedThrough(w, w.victoria.id, monthEndOf(day))
      await reverseGoods(
        await w.ctxOf(w.olumide.user),
        { id: out.receipt.id, reason: Q },
        afterApproval(po),
      )
      const [received, reversed] = await ledgerOf(tx, w.org.id)
      expect(received?.entryDate).toBe(day)
      expect(reversed?.entryDate).toBe(addDays(monthEndOf(day), 1))
      expect(reversed?.reverses).toBe(received?.id)
      expect(await description(w, reversed?.id ?? '')).toMatch(
        /^Reversal of goods received GRN-0001 · Received .+ because .+ is locked$/,
      )
      expect(net([...(received?.rows ?? []), ...(reversed?.rows ?? [])])).toBe('0.00')
    }))

  it('a delivery dated before the start, synced after the openings were sent, posts on start + 1 with its memo on every line', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const day = lagosTodayIso(afterApproval(po))
      // The PO can't be received before its approval day, so the books start after that day.
      const start = addDays(day, 3)
      await startBooks(tx, w.org, w.victoria.id, { startOn: start })
      await receive(w, po, { receivedOn: day, queued: true })
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(addDays(start, 1))
      expect(await description(w, entry?.id ?? '')).toMatch(/because the books start on /)
      const memos = await tx.execute<{ memo: string | null }>(
        sql`select memo from journal_lines where entry_id = ${entry?.id ?? ''}`,
      )
      expect(memos.rows.every((m) => m.memo?.includes('because the books start on'))).toBe(true)
    }))

  it('a delivery before the start and a lock beyond it posts the day after the lock, the lock winning the words', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const day = lagosTodayIso(afterApproval(po))
      const start = addDays(day, 1)
      const lock = monthEndOf(addDays(start, 40))
      await startBooks(tx, w.org, w.victoria.id, { startOn: start, lockedThrough: lock })
      await receive(w, po, { receivedOn: day, queued: true })
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(addDays(lock, 1))
      expect(await description(w, entry?.id ?? '')).toMatch(/ is locked$/)
    }))

  it('while the openings aren’t sent (a start date, not started), a delivery and its reversal post nothing', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const day = lagosTodayIso(afterApproval(po))
      await ledgerReady(tx, w.org)
      await tx
        .insert(booksSettings)
        .values({ organizationId: w.org.id, entityId: w.victoria.id })
        .onConflictDoNothing()
      await tx.execute(sql`update books_settings set ledger_start_on = ${addDays(day, -2)}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const out = await receive(w, po)
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: Q })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
    }))

  it('a delivery dated after the lock and the start posts on its own day, without a memo', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, {
        startOn: addDays(day, -90),
        lockedThrough: monthEndOf(addDays(day, -45)),
      })
      await receive(w, po)
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(day)
      expect(await description(w, entry?.id ?? '')).toBe('Goods received GRN-0001')
    }))
})
