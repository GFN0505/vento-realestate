import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { goodsReceipts, ledgerAccounts, postingLinks } from '@/db/schema'
import { reverseGoods } from '@/modules/projects/goods.service'
import {
  afterApproval,
  type ProcurementWorld,
  procurementWorld,
  receive,
} from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import { createOrganization, createPurchaseOrder, startBooks } from '@/test/factories'
import { ledgerOf, ledgerRowCount, monthEndOf } from './posting.test-world'
import { post } from './seam'

// Goods received post (Finance slice 2 plan §2, §9; decision 0063, owner Q4), through the real
// goods service: Dr 1420 per phase with the project, phase and vendor; Cr 2120 with the vendor
// and project; the mirror on reversal; nothing for a delivery worth nothing; never refused, a
// closed day posting on the first open day with the reason; Lagos days for reversals; atomic and
// idempotent.

/** 2,000 bags of cement at ₦9,800 (substructure) and 500 blocks at ₦1,200 (superstructure). */
async function twoPhaseOrder(w: ProcurementWorld) {
  return createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
    status: 'approved',
    lines: [
      { phase: 'substructure', quantity: '2000', rate: '9800' },
      { phase: 'superstructure', description: 'Blocks 9 inch', quantity: '500', rate: '1200' },
    ],
  })
}

type Po = Awaited<ReturnType<typeof twoPhaseOrder>>

const lineOf = (po: Po, i: number, accepted: string, extra = {}) => ({
  poLineId: po.lines[i]?.id ?? '',
  accepted,
  ...extra,
})

/** GRN: 1,200 bags (₦11,760,000) and 500 blocks (₦600,000). */
const delivery = (po: Po) => [lineOf(po, 0, '1200'), lineOf(po, 1, '500')]

async function phasesOf(w: ProcurementWorld, entryId: string) {
  const result = await w.tx.execute<{ code: string; phase_id: string | null; contact_id: string }>(
    sql`select a.code, l.phase_id, l.contact_id from journal_lines l
      join ledger_accounts a on a.id = l.account_id
      where l.organization_id = ${w.org.id} and l.entry_id = ${entryId} order by l.position`,
  )
  return result.rows
}

async function setUp(tx: Parameters<typeof procurementWorld>[0], startOn?: string) {
  const w = await procurementWorld(tx)
  const po = await twoPhaseOrder(w)
  const day = lagosTodayIso(afterApproval(po))
  await startBooks(tx, w.org, w.victoria.id, { startOn: startOn ?? addDays(day, -30) })
  return { w, po, day }
}

describe('goods received post', () => {
  it('GRN: Dr 1420 per phase with project, phase and vendor; Cr 2120 the total', () =>
    withRollback(async (tx) => {
      const { w, po, day } = await setUp(tx)
      const out = await receive(w, po, { lines: delivery(po) })
      const [entry, ...rest] = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(rest).toEqual([])
      expect(entry).toMatchObject({
        number: 1,
        entryDate: day,
        key: 'grn:received',
        postedBy: w.kunle.user.id,
        lines: ['Dr 1420 11760000.00', 'Dr 1420 600000.00', 'Cr 2120 12360000.00'],
      })
      expect(entry?.rows.every((r) => r.project_id === w.vg.id)).toBe(true)
      expect(await phasesOf(w, entry?.id ?? '')).toEqual([
        { code: '1420', phase_id: w.vg.phaseOf('substructure').id, contact_id: w.bua.id },
        { code: '1420', phase_id: w.vg.phaseOf('superstructure').id, contact_id: w.bua.id },
        { code: '2120', phase_id: null, contact_id: w.bua.id },
      ])
      const [link] = await tx
        .select()
        .from(postingLinks)
        .where(eq(postingLinks.sourceId, out.receipt.id))
      expect(link).toMatchObject({ outcome: 'posted', event: 'received', entryId: entry?.id })
    }))

  it('a reversal mirrors the entry, naming it, dated the Lagos day of the reversal', () =>
    withRollback(async (tx) => {
      const { w, po } = await setUp(tx)
      const out = await receive(w, po, { lines: delivery(po) })
      const year = lagosTodayIso().slice(0, 4)
      // 23:30 UTC on 31 Dec is 00:30 on 1 Jan in Lagos (UTC+1, no daylight saving).
      const at = new Date(`${year}-12-31T23:30:00Z`)
      const ctx = await w.ctxOf(w.olumide.user)
      await reverseGoods(ctx, { id: out.receipt.id, reason: 'Entered on the wrong PO' }, at)
      const [received, reversed] = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(reversed).toMatchObject({
        number: 2,
        key: 'grn:reversed',
        entryDate: `${Number(year) + 1}-01-01`,
        reverses: received?.id,
        reason: 'Entered on the wrong PO',
        lines: ['Cr 1420 11760000.00', 'Cr 1420 600000.00', 'Dr 2120 12360000.00'],
      })
    }))

  it('a delivery with everything rejected posts nothing and writes an empty link', () =>
    withRollback(async (tx) => {
      const { w, po } = await setUp(tx)
      const rejected = { rejected: '50', rejectReason: 'damaged' }
      const out = await receive(w, po, { lines: [lineOf(po, 0, '0', rejected)] })
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
      const [link] = await tx
        .select()
        .from(postingLinks)
        .where(eq(postingLinks.sourceId, out.receipt.id))
      expect(link).toMatchObject({ outcome: 'empty', entryId: null })
      const ctx = await w.ctxOf(w.olumide.user)
      await reverseGoods(ctx, { id: out.receipt.id, reason: 'Entered on the wrong PO' })
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
    }))

  it('a delivery dated in a locked month posts on the first open day, saying why', () =>
    withRollback(async (tx) => {
      const { w, po, day } = await setUp(tx)
      const locked = monthEndOf(day)
      await tx.execute(sql`update books_settings set locked_through = ${locked}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const out = await receive(w, po, { lines: delivery(po) })
      expect(out.receipt.reference).toBe('GRN-0001')
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(addDays(locked, 1))
      const description = await descriptionOf(w, entry?.id ?? '')
      expect(description).toMatch(/^Goods received GRN-0001 · Received .+ · posted .+ because /)
      expect(description).toMatch(/ is locked$/)
    }))

  it('one dated on the start day (synced after the openings were sent) posts the day after (Q4)', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await twoPhaseOrder(w)
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: day })
      await receive(w, po, { lines: delivery(po), queued: true })
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(addDays(day, 1))
      expect(await descriptionOf(w, entry?.id ?? '')).toMatch(/because the books start on /)
    }))

  it('posts nothing while the books haven’t started; the reversal then posts the delivery first and mirrors it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await twoPhaseOrder(w)
      const out = await receive(w, po, { lines: delivery(po) })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -1) })
      const ctx = await w.ctxOf(w.olumide.user)
      await reverseGoods(ctx, { id: out.receipt.id, reason: 'Entered on the wrong PO' })
      const [received, reversed, ...rest] = await ledgerOf(tx, w.org.id)
      expect(rest).toEqual([])
      expect(received).toMatchObject({
        key: 'grn:received',
        entryDate: day,
        lines: ['Dr 1420 11760000.00', 'Dr 1420 600000.00', 'Cr 2120 12360000.00'],
      })
      expect(reversed).toMatchObject({
        key: 'grn:reversed',
        reverses: received?.id,
        lines: ['Cr 1420 11760000.00', 'Cr 1420 600000.00', 'Dr 2120 12360000.00'],
      })
    }))

  it('a failed posting rolls the delivery back with it', () =>
    withRollback(async (tx) => {
      const { w, po } = await setUp(tx)
      const [a] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.code, '1420')))
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
        switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and account_id = ${a?.id ?? ''}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(receive(w, po, { lines: delivery(po) })).rejects.toThrow()
      const grns = await tx
        .select({ id: goodsReceipts.id })
        .from(goodsReceipts)
        .where(eq(goodsReceipts.organizationId, w.org.id))
      expect(grns).toEqual([])
    }))

  it('posts each key once, and never another organization’s delivery', () =>
    withRollback(async (tx) => {
      const { w, po } = await setUp(tx)
      const out = await receive(w, po, { lines: delivery(po) })
      const actor = { organizationId: w.org.id, userId: w.kunle.user.id, name: 'Kunle Ojo' }
      const key = { source: 'grn' as const, id: out.receipt.id, event: 'received' as const }
      await expect(post(tx, actor, key)).resolves.toEqual({ outcome: 'already' })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.number)).toEqual([1])
      const other = await createOrganization(tx)
      const theirs = { organizationId: other.id, userId: other.owner.id, name: other.owner.name }
      await expect(post(tx, theirs, key)).rejects.toThrow(/no grn/)
      expect(await ledgerRowCount(tx, other.id)).toBe(0)
    }))
})

async function descriptionOf(w: ProcurementWorld, entryId: string) {
  const result = await w.tx.execute<{ description: string }>(
    sql`select description from journal_entries where id = ${entryId}`,
  )
  return result.rows[0]?.description ?? ''
}
