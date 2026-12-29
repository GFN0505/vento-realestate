import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelRequest, decide, expireDue } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { reverseGoods } from '@/modules/projects/goods.service'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { approveAs, REASON, rulesWorld } from './bills.approve.test-world'
import { approve, auditActions, posting, type RulesWorld, waiting } from './bills.edges.test-world'

// Maker-checker and the approval's re-checks (slice 8 plan §5 "Approval plug-in", rule 11).

const T = { timeout: 120_000 }

/** After a refused approval: a draft again, nothing posted, and the words the maker reads. */
async function expectSentBack(tx: DbOrTx, w: RulesWorld, id: string, words: RegExp) {
  const bill = await w.client().finance.bills.get({ id })
  expect(bill.status).toBe('draft')
  expect(bill.cameBack).toMatchObject({ kind: 'stale', note: expect.stringMatching(words) })
  expect(await posting(tx, w.org.id, id)).toEqual([])
}

const refused = async (w: RulesWorld, requestId: string) =>
  expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
    code: 'CONFLICT',
  })

describe('maker-checker', () => {
  it('whoever changed the draft cannot approve it; someone else can', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      // A third Finance person: the maker and the owner (who changes it) are both excluded.
      const ada = await createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' })
      const made = await w.client().finance.bills.create(w.poBill())
      const file = await w.invoiceFile(w.org.owner)
      const { entityId: _e, ...fields } = w.poBill({ invoiceFileId: file.id })
      const changed = await w
        .client(w.org.owner)
        .finance.bills.update({ ...fields, id: made.id, version: made.version })
      const sent = await w
        .client()
        .finance.bills.send({ id: made.id, version: changed.version, reason: REASON })
      const requestId = sent.bill.waiting?.requestId ?? ''
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await approve(w, tx, requestId, ada.user)
      expect((await w.billRow(made.id)).approvedByUserId).toBe(ada.user.id)
    }),
  )

  it('a viewer and an approver of another company only cannot approve', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      for (const user of [viewer.user, kemi.user]) {
        await expect(approveAs(await w.ctx(user), b.requestId)).rejects.toMatchObject({
          code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/),
        })
      }
      expect((await w.billRow(b.id)).status).toBe('waiting')
    }),
  )

  it('a second approval of an approved bill is refused and posts nothing more', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await approve(w, tx, b.requestId)
      const ada = await createMember(tx, w.org, { role: 'finance' })
      await expect(approveAs(await w.ctx(ada.user), b.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect(await posting(tx, w.org.id, b.id)).toHaveLength(3)
    }),
  )
})

describe('the re-checks at approval', () => {
  it('an account switched off since sending expires it, naming the account', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const account = await w.accountId('6100')
      const b = await waiting(
        w,
        w.poBill({
          purchaseOrderId: null,
          invoiceTotal: '1000.00',
          lines: [
            {
              kind: 'account',
              accountId: account,
              description: 'Billboards',
              amount: '1000.00',
              vat: 'none',
              noVatReason: 'Exempt supply',
              whtCategory: 'other_services',
            },
          ],
        }),
      )
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
        switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and account_id = ${account}
          and entity_id = ${w.victoria.id}`)
      await refused(w, b.requestId)
      await expectSentBack(tx, w, b.id, /6100 Marketing/)
    }),
  )

  it('a delivery reversed behind the guard expires it, naming the delivery', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update goods_receipts set reversed_at = now(),
        reversed_by_user_id = ${w.org.owner.id}, reversed_reason = 'Forced for the test'
        where id = ${w.grn2.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await refused(w, b.requestId)
      await expectSentBack(tx, w, b.id, new RegExp(w.grn2.reference))
    }),
  )

  it('a delivery a waiting bill takes cannot be reversed at all', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await expect(
        reverseGoods(await w.ctx(w.org.owner), { id: w.grn1.id, reason: 'Wrong bags.' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'goods_billed' } })
      await approve(w, tx, b.requestId)
      expect((await w.billRow(b.id)).status).toBe('approved')
    }),
  )

  it('a maker who lost the permission since sending gets the draft back', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await tx.execute(sql`update members set role_id = ${w.org.roleIds.get('viewer')}
        where organization_id = ${w.org.id} and user_id = ${w.tunde.user.id}`)
      await refused(w, b.requestId)
      expect((await w.billRow(b.id)).status).toBe('draft')
      expect(await posting(tx, w.org.id, b.id)).toEqual([])
    }),
  )
})

describe('released: a request that ends without approving', () => {
  it('cancelled by its maker: a draft again, takes kept, audited', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await cancelRequest(await w.ctx(), b.requestId)
      const bill = await w.client().finance.bills.get({ id: b.id })
      expect(bill).toMatchObject({ status: 'draft', cameBack: { kind: 'cancelled' } })
      expect(await w.takes(b.id)).toHaveLength(2)
      expect(await auditActions(tx, w.org.id, b.id)).toContain('finance.bill.sent_back')
      // The maker cancelled it, so the maker is the actor, not the system.
      const by = await tx.execute<{ id: string | null; name: string }>(sql`
        select actor_user_id as id, actor_name as name from audit_events
        where organization_id = ${w.org.id} and target_id = ${b.id}
          and action = 'finance.bill.sent_back'`)
      expect(by.rows).toEqual([{ id: w.tunde.user.id, name: w.tunde.user.name }])
    }),
  )

  it('expired after seven days: a draft again, saying it expired', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      const bill = await w.client().finance.bills.get({ id: b.id })
      expect(bill).toMatchObject({ status: 'draft', cameBack: { kind: 'expired' } })
    }),
  )

  it('rejected after its month was locked: still comes back as a draft', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await decide(
        await w.ctx(w.org.owner),
        { requestId: b.requestId, decision: 'reject', comment: 'Month is closed.' },
        approvalPlugins(),
      )
      expect((await w.billRow(b.id)).status).toBe('draft')
    }),
  )
})
