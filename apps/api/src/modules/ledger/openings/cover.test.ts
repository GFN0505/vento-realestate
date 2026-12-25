import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { receipts } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { postingWorld } from '../posting.test-world'
import { backdate, cover } from './openings.test-world'

// Covered links (Finance slice 3 plan §2 "Covered"): the keys the opening balances already
// stand for, written on approval so a later catch-up or post skips them. Only sources on or
// before the start, only in the company, never a key with a link already, and a rerun writes 0.

const S = addDays(TODAY, -20)
const BEFORE = addDays(TODAY, -30)

describe('covered links', () => {
  it('cover each kind on or before the start, in the company only; a rerun writes nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      await w.setTerms({ percent: '15.00', clause: null }, { percent: '15.00', clause: null })
      const kept = await w.offer('A-02', w.adaeze.id)
      const r1 = await w.record(w.tunde.user, kept, '10000000.00')
      const late = await w.record(w.tunde.user, kept, '1000000.00', { reference: 'TRF-L' })
      await backdate(tx, 'receipts', { column: 'id', id: r1.receipt.id }, BEFORE)
      const ended = await w.paidSale('C-01')
      const { refundId, endingId } = await w.endWithRefund(ended, 'cancelled')
      const paid = await w.pay(w.tunde.user, refundId, '1000000.00')
      const endedReceipts = await tx
        .select({ id: receipts.id })
        .from(receipts)
        .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.subscriptionId, ended)))
      for (const r of endedReceipts)
        await backdate(tx, 'receipts', { column: 'id', id: r.id }, BEFORE)
      await backdate(tx, 'subscription_endings', { column: 'id', id: endingId }, BEFORE)
      await backdate(tx, 'refund_payments', { column: 'id', id: paid.payment.id }, BEFORE)
      const c = { organizationId: w.org.id, entityId: w.victoria.id, startOn: S }
      const { written } = await cover(tx, c)
      expect(written).toMatchObject({
        'receipt · recorded': 1 + endedReceipts.length,
        'refund · due': 1,
        'refund_payment · paid': 1,
      })
      const links = await tx.execute<{ source_id: string; outcome: string; entity_id: string }>(
        sql`select source_id, outcome::text, entity_id from posting_links
          where organization_id = ${w.org.id}`,
      )
      expect(
        links.rows.every((l) => l.outcome === 'covered' && l.entity_id === w.victoria.id),
      ).toBe(true)
      expect(links.rows.map((l) => l.source_id)).not.toContain(late.receipt.id)
      const again = await cover(tx, c)
      expect(Object.values(again.written).every((n) => n === 0)).toBe(true)
      // Parkview, the other company, has nothing covered by Victoria's start.
      const parkview = await cover(tx, { ...c, entityId: w.parkview.id })
      expect(Object.values(parkview.written).every((n) => n === 0)).toBe(true)
    }))
})
