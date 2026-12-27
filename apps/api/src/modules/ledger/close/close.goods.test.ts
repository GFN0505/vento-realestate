import { addDays, dueDateText, lagosTodayIso, monthLabel, monthName } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createPurchaseOrder, startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { ledgerOf, monthEndOf } from '../posting.test-world'
import { reopenPlugin } from './approvals'

// Goods received are never refused for a lock (decision 0063): dated in a locked month, the
// entry goes on the first open day with the reason in full.

describe('a delivery into a locked month', { timeout: 90_000 }, () => {
  it('says when it arrived, when it posted and which month is locked', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -60) })
      const locked = monthEndOf(day)
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      await receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }] })
      const [entry] = await ledgerOf(tx, w.org.id)
      const posted = addDays(locked, 1)
      expect(entry).toMatchObject({
        entryDate: posted,
        lines: ['Dr 1420 980000.00', 'Cr 2120 980000.00'],
      })
      const { rows } = await tx.execute<{ description: string }>(
        sql`select description from journal_entries where id = ${entry?.id}`,
      )
      expect(rows[0]?.description).toBe(
        `Goods received GRN-0001 · Received ${dueDateText(day)} · posted ${dueDateText(posted)} because ${monthLabel(locked)} is locked`,
      )
    }))

  it('shows under *Since then* when its month is asked to be reopened; it stays where it posted', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -60) })
      const locked = monthEndOf(day)
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      await receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }] })
      const from = `${locked.slice(0, 8)}01`
      const described = await reopenPlugin.describe(tx, await contextFor(tx, w.org.owner, w.org), {
        entityId: w.victoria.id,
        from,
        lockedThrough: locked,
        reason: 'Missed bank charges',
      })
      const since = described.summary.changes.find((c) => c.field === 'Since then')
      expect(since?.after).toBe(
        `1 delivery received in ${monthName(from)} posted on ${dueDateText(addDays(locked, 1))}; it stays where it posted`,
      )
    }))
})
