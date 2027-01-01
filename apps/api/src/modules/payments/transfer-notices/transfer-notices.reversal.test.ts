import type { ReversalReason } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { noticeOn, noticeState } from './notices.test-world'

// Decision 0097 (coordinator's decision 3): reversing the receipt that answered a notice puts it
// back to waiting, in the reversal's transaction, for the reasons that say the money is still to
// be placed; a waiting twin keeps it received; the reversal holds the notice after the sale.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  await w.reverseRule()
  const sale = await w.offer('A-02', w.adaeze.id)
  const as = (user = w.tunde.user) =>
    clientAs(tx, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
  /** Asks for the reversal as Tunde; `approve` has Aisha approve it. */
  const reverse = async (receiptId: string, reason: ReversalReason) => {
    const asked = await as().finance.receipts.reverse({ id: receiptId, reason, note: 'Checked' })
    if (asked.status !== 'pending') throw new Error('expected pending')
    return () =>
      as(w.aisha.user).approvals.decide({ requestId: asked.requestId, decision: 'approve' })
  }
  return { ...w, sale, as, reverse }
}

const audit = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ after: { status: string }; metadata: { kept?: string } }>(sql`
      select after, metadata from audit_events where organization_id = ${organizationId}
        and action = 'finance.transfer_notice.reopened'`)
  ).rows

describe('a reversed receipt’s notice', T, () => {
  it.each(['recalled_by_bank', 'aml_review', 'recorded_twice'] as const)(
    'stays received when the receipt is reversed as %s',
    (reason) =>
      withRollback(async (tx) => {
        const w = await world(tx)
        const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
        const out = await w.record(w.tunde.user, w.sale, AMOUNT)
        await (await w.reverse(out.receipt.id, reason))()
        expect(await noticeState(tx, id)).toMatchObject({
          status: 'received',
          receipt_id: out.receipt.id,
        })
        expect(await audit(tx, w.org.id)).toEqual([])
      }),
  )

  it('stays received when the buyer has told us the same transfer again since', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const out = await w.record(w.tunde.user, w.sale, AMOUNT)
      const twin = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await (await w.reverse(out.receipt.id, 'wrong_subscription'))()
      expect((await noticeState(tx, id))?.status).toBe('received')
      expect((await noticeState(tx, twin))?.status).toBe('waiting')
      const [row] = await audit(tx, w.org.id)
      expect(row?.after.status).toBe('received')
      expect(row?.metadata.kept).toBeTruthy()
    }))

  it('can be answered again by the next receipt, as any waiting notice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const first = await w.record(w.tunde.user, w.sale, AMOUNT)
      await (await w.reverse(first.receipt.id, 'other'))()
      expect((await noticeState(tx, id))?.status).toBe('waiting')
      const second = await w.record(w.tunde.user, w.sale, AMOUNT)
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'received',
        receipt_id: second.receipt.id,
      })
    }))
})

describe('the reversal’s lock order', T, () => {
  it('waits on a notice held elsewhere after taking the sale, then reopens it: no deadlock', async () => {
    const w = await db.transaction(async (tx) => {
      const r = await world(tx)
      const id = await noticeOn(tx, r.org.id, r.sale, AMOUNT)
      const out = await r.record(r.tunde.user, r.sale, AMOUNT)
      return { ...r, id, receiptId: out.receipt.id }
    })
    const as = (user = w.tunde.user) =>
      clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
    const asked = await as().finance.receipts.reverse({
      id: w.receiptId,
      reason: 'wrong_amount',
      note: 'Checked',
    })
    if (asked.status !== 'pending') throw new Error('expected pending')
    let release = () => {}
    const released = new Promise<void>((r) => {
      release = r
    })
    let held = (_pid: number) => {}
    const holding = new Promise<number>((r) => {
      held = r
    })
    const holder = db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
      await tx.execute(sql`select 1 from transfer_notices where id = ${w.id} for update`)
      held(rows[0]?.pid ?? 0)
      await released
    })
    const pid = await holding
    const approving = as(w.aisha.user).approvals.decide({
      requestId: asked.requestId,
      decision: 'approve',
    })
    let waited = false
    for (let i = 0; i < 500 && !waited; i++) {
      const { rows } = await db.execute<{ w: boolean }>(sql`select exists (select 1
        from pg_stat_activity where wait_event_type = 'Lock'
          and ${pid}::int = any(pg_blocking_pids(pid))) as w`)
      waited = rows[0]?.w ?? false
      if (!waited) await new Promise((r) => setTimeout(r, 20))
    }
    expect(waited).toBe(true)
    release()
    const results = await Promise.allSettled([holder, approving])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(await noticeState(db, w.id)).toMatchObject({ status: 'waiting', receipt_id: null })
  })
})
