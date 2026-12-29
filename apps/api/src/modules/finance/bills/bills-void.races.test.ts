import { billInput, sendBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { db } from '@/db/client'
import { contextFor, createMember, createReadyFile } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { REASON, rulesWorld, settleCommittedFiles } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'
import { createBill } from './draft'
import { sendBill } from './send'

// An approved bill's void at once on real connections (decision 0082): two people asking at the
// same moment make one request; approving while the asker cancels ends one way only. Each test
// commits its own organization; 0108's deferred checks run for real.

const T = { timeout: 120_000 }
const ROUNDS = 4
const WHY = 'Recorded against the wrong PO.'

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

/** A committed world with a bill made and sent by Tunde and approved by the owner. */
async function approvedBill() {
  const w = (await db.transaction(async (tx) => {
    const world = await rulesWorld(tx)
    await settleCommittedFiles(tx, world.org.id)
    return world
  })) as BillsWorld
  const b = await db.transaction(async (tx) => {
    const ctx = await contextFor(tx, w.tunde.user, w.org, w.storage)
    const file = await createReadyFile(tx, w.org, {
      uploadedBy: w.tunde.user,
      storage: w.storage,
      purpose: 'vendor_invoice',
      originalName: 'BUA-INV-55821.pdf',
    })
    const made = await createBill(ctx, billInput.parse({ ...w.poBill(), invoiceFileId: file.id }))
    const out = await sendBill(
      ctx,
      sendBillInput.parse({ id: made.id, version: made.version, reason: REASON }),
    )
    await settleCommittedFiles(tx, w.org.id)
    return { id: made.id, requestId: out.bill.waiting?.requestId ?? '' }
  })
  const owner = await contextFor(db, w.org.owner, w.org, w.storage)
  await decide(owner, { requestId: b.requestId, decision: 'approve' }, approvalPlugins())
  const [row] = (
    await db.execute<{ version: number }>(sql`select version from vendor_bills where id = ${b.id}`)
  ).rows
  return { w, id: b.id, version: row?.version ?? 0 }
}

const bills = (w: BillsWorld, user = w.tunde.user) =>
  clientAs(db, user, { storage: w.storage }).client

async function state(orgId: string, billId: string) {
  const r = await db.execute<{ status: string; pending: number; mirrors: number }>(sql`
    select b.status::text,
      (select count(*)::int from approval_requests q where q.organization_id = b.organization_id
        and q.subject_id = b.id and q.action_key = 'finance.bill.void'
        and q.status = 'pending') as pending,
      (select count(*)::int from journal_entries e where e.organization_id = b.organization_id
        and e.source_id = b.id and e.event = 'voided') as mirrors
    from vendor_bills b where b.organization_id = ${orgId} and b.id = ${billId}`)
  return r.rows[0]
}

describe('two people asking to void one approved bill at once', () => {
  it('makes one request; the other is told a void already waits', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { w, id, version } = await approvedBill()
      const ada = await db.transaction((tx) =>
        createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' }),
      )
      const ask = (user: typeof ada.user) =>
        outcome(bills(w, user).finance.bills.void({ id, version, reason: WHY }))
      const results = await Promise.all([ask(w.tunde.user), ask(ada.user)])
      expect(results.filter((r) => r === 'ok')).toHaveLength(1)
      expect(results.filter((r) => r !== 'ok')[0]).toMatch(/^(void_pending|approval_pending)$/)
      expect(await state(w.org.id, id)).toEqual({ status: 'approved', pending: 1, mirrors: 0 })
    }
  })
})

describe('approving a void while its asker cancels it', () => {
  it('ends one way: void with its mirror, or approved with no request left', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { w, id, version } = await approvedBill()
      const asked = await bills(w).finance.bills.void({ id, version, reason: WHY })
      const requestId = asked.bill.voidWaiting?.requestId ?? ''
      const owner = await contextFor(db, w.org.owner, w.org, w.storage)
      const approve = () =>
        outcome(decide(owner, { requestId, decision: 'approve' }, approvalPlugins()))
      const cancel = () => outcome(bills(w).approvals.cancel({ id: requestId }))
      const [approved, cancelled] =
        round % 2 === 0
          ? await Promise.all([approve(), cancel()])
          : (await Promise.all([cancel(), approve()])).reverse()
      const after = await state(w.org.id, id)
      expect([approved, cancelled].filter((r) => r === 'ok')).toHaveLength(1)
      if (approved === 'ok') {
        expect(after).toEqual({ status: 'void', pending: 0, mirrors: 1 })
      } else {
        expect(after).toEqual({ status: 'approved', pending: 0, mirrors: 0 })
      }
    }
  })
})
