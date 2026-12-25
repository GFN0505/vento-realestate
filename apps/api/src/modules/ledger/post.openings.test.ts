import { addDays, dueDateText } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { booksSettings, importJobs, postingLinks, receipts, subscriptions } from '@/db/schema'
import {
  type RegisterWorld,
  registerWorld,
  soldRow,
  stage,
  TODAY,
  tableCounts,
} from '@/modules/sales/register-import/register-import.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady, startBooks } from '@/test/factories'
import { post } from './post'
import { ledgerOf, ledgerRowCount, monthEndOf, saleBalance } from './posting.test-world'
import { postedNaming } from './seam'

// Opening positions post (Finance slice 2 plan §2, §9; decisions 0048 and 0066, owner Q1): a
// sales register import after the company's books started posts each paid to date against
// opening balance equity (3200), dated the start; its Undo posts the mirror first and then
// deletes the sales and buyers the lines name; an import before the start posts nothing.

const START = addDays(TODAY, -30)

async function imported(w: RegisterWorld, rows = [soldRow(1), soldRow(2)]) {
  const c = w.client()
  const jobId = await stage(c, w.vg.id, rows)
  await c.sales.registerImport.check({ jobId })
  await c.sales.registerImport.commit({ jobId })
  const subs = await w.tx
    .select({ id: subscriptions.id, contactId: subscriptions.contactId })
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.importJobId, jobId)))
    .orderBy(asc(subscriptions.number))
  return { jobId, subs }
}

/** Opening balances sent and waiting (raw: the services' path is books-start.test.ts). */
async function waiting(w: RegisterWorld) {
  await ledgerReady(w.tx, w.org)
  const values = { ledgerStartOn: START, openingSentAt: new Date() }
  await w.tx
    .insert(booksSettings)
    .values({ organizationId: w.org.id, entityId: w.victoria.id, ...values })
    .onConflictDoUpdate({
      target: [booksSettings.organizationId, booksSettings.entityId],
      set: values,
    })
}

const started = (w: RegisterWorld, lockedThrough?: string) =>
  startBooks(w.tx, w.org, w.victoria.id, { startOn: START, lockedThrough })

describe('opening positions post', () => {
  it('an import after the start: Dr 3200 / Cr 2200 per sale, dated the start, naming sale and buyer', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { subs } = await imported(w)
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => [e.number, e.key, e.entryDate, e.lines])).toEqual([
        [1, 'opening_position:imported', START, ['Dr 3200 40000000.00', 'Cr 2200 40000000.00']],
        [2, 'opening_position:imported', START, ['Dr 3200 40000000.00', 'Cr 2200 40000000.00']],
      ])
      const credited = entries.map((e) => e.rows[1])
      expect(credited.map((r) => r?.subscription_id).sort()).toEqual(subs.map((s) => s.id).sort())
      expect(credited.every((r) => r?.project_id === w.vg.id)).toBe(true)
      const [sale] = subs
      expect(credited.find((r) => r?.subscription_id === sale?.id)?.contact_id).toBe(
        sale?.contactId,
      )
    }))

  it('Undo posts the mirror first, then removes what the import added; the ledger keeps both', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const before = await tableCounts(tx, w.org.id)
      const { jobId, subs } = await imported(w)
      await w.client().sales.registerImport.undo({ jobId })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => e.key)).toEqual([
        'opening_position:imported',
        'opening_position:imported',
        'opening_position:undone',
        'opening_position:undone',
      ])
      const [first, second, undoFirst, undoSecond] = entries
      expect(undoFirst).toMatchObject({
        entryDate: START,
        reverses: first?.id,
        reason: 'Sales register import undone',
        lines: ['Cr 3200 40000000.00', 'Dr 2200 40000000.00'],
      })
      expect(undoSecond?.reverses).toBe(second?.id)
      for (const s of subs) {
        expect(await saleBalance(tx, w.org.id, s.id, '2200')).toEqual({
          ngn: '0.00',
          amount: '0.00',
        })
      }
    }))

  it('an import before the books start posts nothing, and its Undo goes ahead', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await imported(w)
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      await w.client().sales.registerImport.undo({ jobId })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
    }))

  it('Undo of an import inside the opening balances posts Dr 2200 / Cr 3200 at the start (owner Q2)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await imported(w, [soldRow(1)])
      await started(w)
      await w.client().sales.registerImport.undo({ jobId })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => [e.key, e.entryDate, e.reverses, e.reason, e.lines])).toEqual([
        [
          'opening_position:undone_covered',
          START,
          null,
          'Sales register import undone',
          ['Dr 2200 40000000.00', 'Cr 3200 40000000.00'],
        ],
      ])
      const [job] = await tx
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('undone')
    }))

  it('an import, and an Undo, are refused while opening balances wait for approval (owner Q1)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await imported(w, [soldRow(1)])
      await waiting(w)
      const message = `Opening balances for ${w.victoria.name} are waiting for approval.`
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'openings_waiting' },
        message: expect.stringContaining(message),
      })
      const c = w.client()
      const next = await stage(c, w.vg.id, [soldRow(2, { unitNumber: 'B-02' })])
      await c.sales.registerImport.check({ jobId: next })
      const before = await tableCounts(tx, w.org.id)
      await expect(c.sales.registerImport.commit({ jobId: next })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'openings_waiting' },
      })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
    }))

  it('the same Undo is refused once a month is locked over the start', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await imported(w, [soldRow(1)])
      await started(w, monthEndOf(START))
      // Just the covered link: nothing posts.
      expect(await ledgerRowCount(tx, w.org.id)).toBe(1)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(1)
    }))

  it('an import into a locked start is refused whole, saying Finance reopens it (owner, 24 Dec)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w, monthEndOf(START))
      const before = await tableCounts(tx, w.org.id)
      await expect(imported(w, [soldRow(1)])).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: `Paid to date goes into the books on their start, ${dueDateText(START)}, and that month is locked. Ask Finance to reopen it to import.`,
      })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
    }))

  it('its Undo once the start month is locked is refused in the matching words', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId } = await imported(w, [soldRow(1)])
      await tx.execute(sql`update books_settings set locked_through = ${monthEndOf(START)}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: `Paid to date came into the books on their start, ${dueDateText(START)}, and that month is locked. Ask Finance to reopen it to undo this import.`,
      })
    }))

  it('Undo’s re-check sees any line naming its sales or buyers beyond their openings', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      const { jobId, subs } = await imported(w)
      const openings = await tx
        .select({ id: receipts.id })
        .from(receipts)
        .where(eq(receipts.importJobId, jobId))
      const named = { subscriptionIds: subs.map((s) => s.id), contactIds: [] }
      await expect(postedNaming(tx, w.org.id, named, [])).resolves.toBe(true)
      const except = openings.map((o) => o.id)
      await expect(postedNaming(tx, w.org.id, named, except)).resolves.toBe(false)
      const buyers = { subscriptionIds: [], contactIds: subs.map((s) => s.contactId) }
      await expect(postedNaming(tx, w.org.id, buyers, [])).resolves.toBe(true)
    }))

  it('an undo is one key under either event: a repeat as the other is already, not a unique violation', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await started(w)
      await imported(w, [soldRow(1)])
      const [opening] = await tx
        .select({ id: receipts.id })
        .from(receipts)
        .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.kind, 'opening')))
      const id = opening?.id ?? ''
      const actor = { organizationId: w.org.id, userId: w.org.owner.id, name: 'Olumide' }
      // Counted by the opening balances: its undo was covered.
      await tx.insert(postingLinks).values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        sourceType: 'opening_position',
        sourceId: id,
        event: 'undone_covered',
        outcome: 'covered',
      })
      const before = await ledgerRowCount(tx, w.org.id)
      expect(await post(tx, actor, { source: 'opening_position', id, event: 'undone' })).toEqual({
        outcome: 'already',
      })
      expect(
        await post(tx, actor, { source: 'opening_position', id, event: 'undone_covered' }),
      ).toEqual({ outcome: 'already' })
      expect(await ledgerRowCount(tx, w.org.id)).toEqual(before)
    }))
})
