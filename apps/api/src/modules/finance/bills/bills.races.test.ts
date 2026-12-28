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

// Two writers at once on real connections (Finance slice 8 plan §9 "Races", the approval half):
// an approval and a void of one bill; two approvals clearing one delivery. Each test commits its
// own organization; the commit checks (0108's deferred guards) run for real.

const T = { timeout: 120_000 }
const ROUNDS = 4

const committed = () =>
  db.transaction(async (tx) => {
    const w = await rulesWorld(tx)
    await settleCommittedFiles(tx, w.org.id)
    return w
  }) as Promise<BillsWorld>

const bills = (w: BillsWorld, user = w.tunde.user) =>
  clientAs(db, user, { storage: w.storage }).client.finance.bills

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

/**
 * A bill made and sent by Tunde, committed in one transaction with its invoice file. The file's
 * incoming copy is marked cleared in the same commit: the files sweep tests count every attached
 * file with an incoming copy left, across organizations, so none of ours is ever visible as one.
 */
async function sent(w: BillsWorld, input = w.poBill()) {
  return db.transaction(async (tx) => {
    const ctx = await contextFor(tx, w.tunde.user, w.org, w.storage)
    const file = await createReadyFile(tx, w.org, {
      uploadedBy: w.tunde.user,
      storage: w.storage,
      purpose: 'vendor_invoice',
      originalName: 'BUA-INV-55821.pdf',
    })
    const made = await createBill(ctx, billInput.parse({ ...input, invoiceFileId: file.id }))
    const out = await sendBill(
      ctx,
      sendBillInput.parse({ id: made.id, version: made.version, reason: REASON }),
    )
    await settleCommittedFiles(tx, w.org.id)
    return { id: made.id, version: out.bill.version, requestId: out.bill.waiting?.requestId ?? '' }
  })
}

async function state(orgId: string, billId: string) {
  const r = await db.execute<{ status: string; entries: number; net: string | null }>(sql`
    select b.status::text,
      (select count(*)::int from journal_entries e where e.organization_id = b.organization_id
        and e.source_type = 'vendor_bill' and e.source_id = b.id) as entries,
      (select (sum(l.credit) - sum(l.debit))::text from journal_lines l
        join ledger_accounts a on a.id = l.account_id
        where l.organization_id = b.organization_id and a.code = '2120') as net
    from vendor_bills b where b.organization_id = ${orgId} and b.id = ${billId}`)
  return r.rows[0]
}

describe('an approval and a void of one bill at once', () => {
  it('lets one win: approved and posted, or void with nothing posted', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const w = await committed()
      const b = await sent(w)
      const owner = await contextFor(db, w.org.owner, w.org, w.storage)
      const approve = () =>
        outcome(decide(owner, { requestId: b.requestId, decision: 'approve' }, approvalPlugins()))
      const voidIt = () =>
        outcome(
          bills(w, w.org.owner).void({ id: b.id, version: b.version, reason: 'Typed twice.' }),
        )
      const [approved, voided] =
        round % 2 === 0
          ? await Promise.all([approve(), voidIt()])
          : (await Promise.all([voidIt(), approve()])).reverse()
      const after = await state(w.org.id, b.id)
      if (approved === 'ok') {
        expect(voided).toBe('stale')
        expect(after).toMatchObject({ status: 'approved', entries: 1, net: '0.00' })
      } else {
        expect(voided).toBe('ok')
        expect(after).toMatchObject({ status: 'void', entries: 0, net: '19600000.00' })
      }
    }
  })
})

describe('two approvals clearing one delivery at once', () => {
  it('clears GRN-0001 exactly: 2120 is nil after both', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const w = await committed()
      const ada = await db.transaction((tx) =>
        createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' }),
      )
      const half = (invoiceNumber: string) =>
        w.poBill({ invoiceNumber, invoiceTotal: '10535000.00' }, { quantity: '1000' })
      const a = await sent(w, half('A-1'))
      const b = await sent(w, half('B-1'))
      const by = async (user: typeof ada.user, requestId: string) =>
        outcome(
          decide(
            await contextFor(db, user, w.org, w.storage),
            { requestId, decision: 'approve' },
            approvalPlugins(),
          ),
        )
      const results = await Promise.all([by(w.org.owner, a.requestId), by(ada.user, b.requestId)])
      expect(results).toEqual(['ok', 'ok'])
      expect((await state(w.org.id, a.id))?.net).toBe('0.00')
      const cleared = await db.execute<{ over: number }>(sql`
        select count(*)::int as over from goods_receipt_lines gl
        where gl.organization_id = ${w.org.id} and gl.value <> (
          select coalesce(sum(t.cleared_ngn), 0) from vendor_bill_receipt_lines t
          where t.goods_receipt_line_id = gl.id)`)
      expect(cleared.rows[0]?.over).toBe(0)
    }
  })
})
