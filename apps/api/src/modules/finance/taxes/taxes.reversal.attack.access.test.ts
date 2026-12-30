import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createApprovalRule, createMember, type TestUser } from '@/test/factories'
import { approveAs } from '../bills/bills.approve.test-world'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import { requestOf } from '../bills/bills-reversal.test-world'
import { reverseRemittance } from './reverse-remittance'
import {
  askRemittanceReversal,
  pendingReversal,
  REMITTED_ON,
  type RemittedWorld,
  remittanceEntryOf,
  remittanceReversalRows,
  remittedWorld,
  WHY,
} from './taxes.reversal.test-world'
import { accountBill, nrsKey } from './taxes.test-world'

// Attack tests, decision 0086: who may decide a remittance's reversal, and what happens to the
// request itself (expiry, cancel, reject, records changing while it waits).

const T = { timeout: 120_000 }

const written = async (tx: DbOrTx, w: RemittedWorld) => [
  (await remittanceReversalRows(tx, w.org.id, w.remittanceId)).length,
  (await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')).length > 0,
]

const endedOf = async (tx: DbOrTx, w: RemittedWorld) =>
  (
    await tx.execute<{ ended: string }>(sql`
      select metadata->>'ended' as ended from audit_events
      where organization_id = ${w.org.id} and target_id = ${w.remittanceId}
        and action = 'finance.wht_remittance.reversal_ended' order by created_at, id`)
  ).rows.map((r) => r.ended)

describe('who decides a remittance’s reversal', () => {
  it('refuses someone who both asked and recorded it', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)

      await expect(approveAs(await w.ctx(w.tunde.user), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      expect(await written(tx, w)).toEqual([0, false])
    }),
  )

  it('does not ask the recorder to approve, and tells them why if they try', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { by: 'owner' })
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })

      const out = await reverseRemittance(await w.ctx(aisha.user), {
        remittanceId: w.remittanceId,
        reason: WHY,
      })
      const requestId = (await pendingReversal(tx, w.org.id, w.remittanceId)) ?? ''

      expect(out.emails.map((e) => e.to)).not.toContain(w.org.owner.email)
      expect(out.emails.map((e) => e.to)).toContain(w.tunde.user.email)
      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringMatching(/record/i),
      })
    }),
  )

  it('lets a Finance approver limited to that company approve', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const femi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)

      await approveAs(await w.ctx(femi.user), requestId)

      expect(await written(tx, w)).toEqual([1, true])
    }),
  )

  it('is not found for a viewer, sales, or an admin under the default rule', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const users: TestUser[] = []
      for (const role of ['viewer', 'sales', 'admin'] as const) {
        users.push((await createMember(tx, w.org, { role })).user)
      }
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)

      for (const user of users) {
        await expect(approveAs(await w.ctx(user), requestId)).rejects.toMatchObject({
          code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/),
        })
        await expect(w.client(user).approvals.cancel({ id: requestId })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      expect(await written(tx, w)).toEqual([0, false])
    }),
  )

  it('is not found for an approver demoted to viewer since the ask', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await tx.execute(sql`update members set role_id = ${w.org.roleIds.get('viewer') ?? ''}
        where id = ${aisha.member.id}`)

      await expect(approveAs(await w.ctx(aisha.user), requestId)).rejects.toMatchObject({
        code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/),
      })
      expect(await written(tx, w)).toEqual([0, false])
    }),
  )

  it('keeps a waiting request’s steps when the rule is deleted afterwards', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin' })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.wht_remittance.reverse'`)

      await expect(approveAs(await w.ctx(admin.user), requestId)).rejects.toMatchObject({
        code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/),
      })
      await approveAs(await w.ctx(w.org.owner), requestId)
      expect(await written(tx, w)).toEqual([1, true])
    }),
  )

  it('reverses only on the last of two steps, each by a different person', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.wht_remittance.reverse'`)
      await createApprovalRule(tx, w.org, {
        actionKey: 'finance.wht_remittance.reverse',
        steps: [['finance'], ['owner', 'finance']],
      })
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)

      await approveAs(await w.ctx(aisha.user), requestId)
      expect(await written(tx, w)).toEqual([0, false])
      await expect(approveAs(await w.ctx(aisha.user), requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await approveAs(await w.ctx(w.org.owner), requestId)

      const rows = await remittanceReversalRows(tx, w.org.id, w.remittanceId)
      expect(rows.map((r) => r.reversed_by)).toEqual([w.org.owner.id])
    }),
  )
})

describe('a waiting reversal’s request', () => {
  it('expires after its time: nothing posts, and it can be asked again', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update approval_requests set expires_at = now() - interval '1 minute'
        where id = ${requestId}`)
      await tx.execute(sql`set local session_replication_role = origin`)

      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })

      expect((await requestOf(tx, requestId))?.status).toBe('expired')
      expect(await written(tx, w)).toEqual([0, false])
      expect(await endedOf(tx, w)).toEqual(['expired'])
      const again = await askRemittanceReversal(tx, w, w.remittanceId)
      expect(again.requestId).not.toBe(requestId)
    }),
  )

  it('is cancelled only by the asker, then can’t be approved, then asked again', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await expect(w.client(w.org.owner).approvals.cancel({ id: requestId })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )

      await w.client().approvals.cancel({ id: requestId })

      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect(await written(tx, w)).toEqual([0, false])
      expect(await endedOf(tx, w)).toEqual(['cancelled'])
      await askRemittanceReversal(tx, w, w.remittanceId)
    }),
  )

  it('rejected with a comment can be asked again and then approved', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const first = await askRemittanceReversal(tx, w, w.remittanceId)
      await decide(
        await w.ctx(w.org.owner),
        { requestId: first.requestId, decision: 'reject', comment: 'Check the receipt.' },
        approvalPlugins(),
      )
      await expect(approveAs(await w.ctx(w.org.owner), first.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })

      const second = await askRemittanceReversal(tx, w, w.remittanceId)
      await approveAs(await w.ctx(w.org.owner), second.requestId)

      expect(await written(tx, w)).toEqual([1, true])
    }),
  )

  it('approved twice writes one reversal and one mirror', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
      await approveAs(await w.ctx(w.org.owner), requestId)
      const lines = await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')

      await expect(approveAs(await w.ctx(w.org.owner), requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })

      expect(await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')).toEqual(lines)
    }),
  )

  it(
    'approved after the bills, vendor and bank account changed still mirrors the original',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await remittedWorld(tx)
        const { requestId } = await askRemittanceReversal(tx, w, w.remittanceId)
        const billId = await accountBill(tx, w, {
          number: 'LRC-LATER',
          total: '1000000.00',
          vendorId: w.roofing.id,
        })
        await payAs(
          tx,
          w,
          await payInput(w, billId, '1000000.00', { paidOn: REMITTED_ON }),
          REMITTED_ON,
        )
        await tx.execute(sql`update contacts set name = 'BUA Renamed Ltd', archived_at = now()
        where id = ${w.bua.id}`)
        await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${w.wema}`)

        await approveAs(await w.ctx(w.org.owner), requestId)
        await settle(tx)

        const paid = await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'paid')
        const mirror = await remittanceEntryOf(tx, w.org.id, w.remittanceId, 'reversed')
        expect(mirror.map((l) => [l.code, l.debit, l.credit, l.contact])).toEqual(
          paid.map((l) => [l.code, l.credit, l.debit, l.contact]),
        )
        const start = await w.client().finance.taxes.remitStart(nrsKey(w))
        expect(start).toMatchObject({ amount: '912000.00', count: 3 })
      }),
  )
})
