import { billInput, sendBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { db } from '@/db/client'
import { gate, pidOf } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { reverseGoods } from '@/modules/projects/goods.service'
import { contextFor, createMember, createReadyFile, type TestUser } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { REASON, rulesWorld, settleCommittedFiles } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'
import { createBill } from './draft'
import { sendBill } from './send'

// The approval against another writer on real connections (slice 8 plan §9 "Races").

const T = { timeout: 120_000 }

async function committedWaiting() {
  const w = (await db.transaction(async (tx) => {
    const made = await rulesWorld(tx)
    await settleCommittedFiles(tx, made.org.id)
    return made
  })) as BillsWorld
  const bill = await db.transaction(async (tx) => {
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
  return { w, bill }
}

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

const approveBy = async (w: BillsWorld, user: TestUser, requestId: string) =>
  outcome(
    decide(
      await contextFor(db, user, w.org, w.storage),
      { requestId, decision: 'approve' },
      approvalPlugins(),
    ),
  )

async function state(w: BillsWorld, billId: string) {
  const r = await db.execute<{ status: string; entries: number }>(sql`
    select b.status::text,
      (select count(*)::int from journal_entries e where e.organization_id = b.organization_id
        and e.source_id = b.id) as entries
    from vendor_bills b where b.organization_id = ${w.org.id} and b.id = ${billId}`)
  return r.rows[0]
}

describe('the approval against another writer', () => {
  it('two approvers at once: one approves, one entry', T, async () => {
    const { w, bill } = await committedWaiting()
    const ada = await db.transaction((tx) => createMember(tx, w.org, { role: 'finance' }))
    const results = await Promise.all([
      approveBy(w, w.org.owner, bill.requestId),
      approveBy(w, ada.user, bill.requestId),
    ])
    expect(results.filter((r) => r === 'ok')).toHaveLength(1)
    expect(await state(w, bill.id)).toEqual({ status: 'approved', entries: 1 })
  })

  it('a goods reversal at once: the reversal is refused and the bill approves', T, async () => {
    const { w, bill } = await committedWaiting()
    const owner = await contextFor(db, w.org.owner, w.org, w.storage)
    const [approved, reversed] = await Promise.all([
      approveBy(w, w.org.owner, bill.requestId),
      outcome(reverseGoods(owner, { id: w.grn1.id, reason: 'Wrong bags.' })),
    ])
    expect([approved, reversed]).toEqual(['ok', 'goods_billed'])
    expect(await state(w, bill.id)).toEqual({ status: 'approved', entries: 1 })
  })

  it('a month lock landing first: the approval waits, then hands the bill back', T, async () => {
    const { w, bill } = await committedWaiting()
    const held = gate()
    const release = gate()
    let holder = 0
    const locking = db.transaction(async (tx) => {
      holder = await pidOf(tx)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      held.open()
      await release.opened
    })
    await held.opened
    const approving = approveBy(w, w.org.owner, bill.requestId)
    for (let i = 0; ; i++) {
      const { rows } = await db.execute(sql`select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and ${holder}::int = any(pg_blocking_pids(pid))`)
      if (rows.length > 0) break
      if (i > 500) throw new Error('the approval never waited on the lock')
      await new Promise((r) => setTimeout(r, 20))
    }
    release.open()
    await locking
    expect(await approving).not.toBe('ok')
    expect(await state(w, bill.id)).toEqual({ status: 'draft', entries: 0 })
  })
})
