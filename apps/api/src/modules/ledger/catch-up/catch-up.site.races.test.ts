import { addDays, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { contextFor, createPurchaseOrder, startBooks } from '@/test/factories'
import { ledgerOf } from '../posting.test-world'
import { runCatchUp } from './run'

// Goods received on real connections while the catch-up runs (Finance slice 3 plan §6, §9
// "Races"): deliveries and reversals recorded live beside a batch post once, in a company's
// numbers without a gap, and a reversal of a delivery not yet reached posts it first.

const T = { timeout: 120_000 }

describe('goods received while the catch-up runs', () => {
  it(
    'live deliveries and reversals beside a batch post each once, with no deadlock',
    T,
    async () => {
      const made = await db.transaction(async (tx) => {
        const w = await procurementWorld(tx)
        const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
          status: 'approved',
          lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
        })
        const day = lagosTodayIso(afterApproval(po))
        const lines = [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }]
        const before = []
        for (let i = 0; i < 6; i++) before.push(await receive(w, po, { lines }))
        await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -1) })
        return { w, po, before }
      })
      const { po, before } = made
      // After the commit the world works on the pool, as live requests do.
      const w = {
        ...made.w,
        tx: db,
        ctxOf: (user: Parameters<typeof contextFor>[1]) =>
          contextFor(db, user, made.w.org, made.w.storage),
      }
      const line = (accepted: string) => [{ poLineId: po.lines[0]?.id ?? '', accepted }]
      const ctx = await w.ctxOf(w.olumide.user)

      const results = await Promise.allSettled([
        runCatchUp(db, w.org.id, w.victoria.id, { batch: 2 }),
        ...Array.from({ length: 4 }, () => receive(w, po, { lines: line('50') })),
        ...before
          .slice(0, 3)
          .map((b) => reverseGoods(ctx, { id: b.receipt.id, reason: 'Wrong PO' })),
      ])
      const failed = results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))
      expect(failed).toEqual([])
      await runCatchUp(db, w.org.id, w.victoria.id)

      const entries = await ledgerOf(db, w.org.id, w.victoria.id)
      const keys = entries.map((e) => `${e.rows[0]?.source_id}:${e.key}`)
      // 6 + 4 deliveries, 3 reversals.
      expect(entries).toHaveLength(13)
      expect(new Set(keys).size).toBe(13)
      expect(entries.map((e) => e.number)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1))
      const { rows } = await db.execute<{ done: number; total: number; finished: boolean }>(sql`
      select catch_up_done as done, catch_up_total as total,
        catch_up_finished_at is not null as finished from books_settings
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      expect(rows[0]?.finished).toBe(true)
      expect(rows[0]?.done).toBe(rows[0]?.total)
    },
  )
})
