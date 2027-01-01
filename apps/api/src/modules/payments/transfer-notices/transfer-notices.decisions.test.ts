import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { noticeOn, noticeState } from './notices.test-world'

// The coordinator's B3a decisions of 1 Jan 2027 (2, 3 and 4), written before the fix pass.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sale = await w.offer('A-02', w.adaeze.id)
  const client = clientAs(tx, w.tunde.user, {
    activeOrganizationId: w.org.id,
    storage: w.storage,
  }).client
  const recordFrom = async (transferNoticeId: string, amount: string) =>
    client.finance.receipts.record({
      ...(await w.input(sale, amount)),
      transferNoticeId,
      seenInBank: true,
    })
  return { ...w, sale, client, recordFrom }
}

describe('B3a decisions', T, () => {
  it('decision 2: a receipt from a notice may differ in amount, and the audit keeps both', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const out = await w.recordFrom(id, '2479000.00')
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'received',
        receipt_id: out.receipt.id,
      })
      const audit = await tx.execute<{ row: string }>(sql`select row_to_json(a)::text as row
        from audit_events a where a.organization_id = ${w.org.id}
          and a.action = 'finance.transfer_notice.received'`)
      expect(audit.rows[0]?.row).toContain('2479167.00')
      expect(audit.rows[0]?.row).toContain('2479000.00')
    }))

  it('decision 3: reversing the receipt puts its notice back to waiting', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.reverseRule()
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      const out = await w.recordFrom(id, AMOUNT)
      const asked = await w.client.finance.receipts.reverse({
        id: out.receipt.id,
        reason: 'wrong_amount',
        note: 'Recorded twice',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await clientAs(tx, w.aisha.user, {
        activeOrganizationId: w.org.id,
        storage: w.storage,
      }).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'approve',
      })
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'waiting',
        receipt_id: null,
        closed_by_user_id: null,
      })
    }))

  it('decision 4: money found later is recorded from a notice marked not in the bank', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await noticeOn(tx, w.org.id, w.sale, AMOUNT)
      await w.client.payments.closeTransferNotice({ id, reason: 'not_in_account' })
      const out = await w.recordFrom(id, AMOUNT)
      expect(await noticeState(tx, id)).toMatchObject({
        status: 'received',
        receipt_id: out.receipt.id,
      })
    }))
})
