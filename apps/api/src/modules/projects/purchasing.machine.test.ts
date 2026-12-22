import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { purchaseOrders } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import {
  createApprovalRule,
  createPurchaseOrder,
  createRegistration,
  createVendor,
} from '@/test/factories'
import { createPo, sendPo } from './po.service'
import { cementPo, defaultPoRules, procurementWorld, TODAY } from './procurement.test-world'

// The PO status machine and its approval guard, attacked with raw SQL (plan §2, 0043): every
// from/to pair is tried against the trigger, and "approved" is refused in every way that isn't
// the engine's own approval.

const ALLOWED: Record<PurchaseOrderStatus, readonly PurchaseOrderStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['partially_received', 'received', 'closed', 'cancelled'],
  partially_received: ['approved', 'received', 'closed'],
  received: ['approved', 'partially_received'],
  closed: [],
  cancelled: [],
}

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

type World = Awaited<ReturnType<typeof procurementWorld>>

/** A PO standing in `status`, reached only along moves the machine allows. */
async function poIn(w: World, status: PurchaseOrderStatus) {
  if (
    status === 'draft' ||
    status === 'approved' ||
    status === 'closed' ||
    status === 'cancelled'
  ) {
    return createPurchaseOrder(w.tx, w.org, w.vg, w.bua, { status })
  }
  const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, { status: 'approved' })
  await w.tx.update(purchaseOrders).set({ status }).where(eq(purchaseOrders.id, po.id))
  return po
}

/** The columns the table's checks tie to a status, so only the machine itself can refuse. */
function moveTo(status: PurchaseOrderStatus) {
  const at = new Date()
  if (status === 'closed') {
    return { status, closedAt: at, closedByUserId: null as string | null, closedReason: 'Done' }
  }
  if (status === 'cancelled') {
    return {
      status,
      cancelledAt: at,
      cancelledByUserId: null as string | null,
      cancelledReason: 'Done',
    }
  }
  return { status }
}

describe('the PO status machine, by raw SQL', () => {
  // draft to approved is the engine's alone and is attacked in the next describe.
  const pairs = PURCHASE_ORDER_STATUSES.flatMap((from) =>
    PURCHASE_ORDER_STATUSES.map((to) => [from, to] as const),
  ).filter(([from, to]) => from !== to && !(from === 'draft' && to === 'approved'))

  it.each(pairs)('moves %s to %s only when the machine allows it', (from, to) =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await poIn(w, from)
      const user = w.org.owner.id
      const set = moveTo(to)
      if ('closedByUserId' in set) set.closedByUserId = user
      if ('cancelledByUserId' in set) set.cancelledByUserId = user
      const error = await attempt(tx, (i) =>
        i.update(purchaseOrders).set(set).where(eq(purchaseOrders.id, po.id)),
      )
      if (ALLOWED[from].includes(to)) {
        expect(error, `${from} → ${to}`).toBeUndefined()
      } else {
        expect(isGuardViolation(error, 'purchase_orders_flow'), `${from} → ${to}`).toBe(true)
      }
    }),
  )

  it('refuses to insert a PO in any status but draft', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const draft = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, draft.id))
      if (!row) throw new Error('draft missing')
      const { id: _id, ...copy } = row
      for (const status of ['approved', 'received', 'closed'] as const) {
        const error = await attempt(tx, (i) =>
          i.insert(purchaseOrders).values({ ...copy, reference: 'PO-9999', status }),
        )
        expect(isGuardViolation(error, 'purchase_orders_flow'), status).toBe(true)
      }
    }))
})

describe('approving a PO by raw SQL', () => {
  const approveRaw = (
    po: string,
    user: string,
    basis: 'rule' | 'no_rule',
    request: string | null,
  ) =>
    sql`update purchase_orders set status = 'approved', approved_at = now(),
      approved_by_user_id = ${user}, approval_basis = ${basis}, approval_request_id = ${request},
      issued_snapshot = '{}'::jsonb where id = ${po}`

  const refusedBy = async (tx: DbOrTx, guard: GuardName, statement: ReturnType<typeof sql>) =>
    expect(isGuardViolation(await attempt(tx, (i) => i.execute(statement)), guard)).toBe(true)

  async function waiting(w: World) {
    const maker = await w.ctxOf(w.kunle.user)
    const po = await createPo(maker, cementPo(w), TODAY)
    const out = await sendPo(
      maker,
      { id: po.id, expectedVersion: po.version, reason: 'Pour next week' },
      TODAY,
    )
    return { po, requestId: out.po.waiting?.requestId ?? '', maker }
  }

  it('refuses basis "rule" while the request is still on its first of two steps', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      const { po, requestId } = await waiting(w)
      await refusedBy(
        tx,
        'purchase_orders_approved_by_engine',
        approveRaw(po.id, w.org.owner.id, 'rule', requestId),
      )
      await w.as(w.aisha.user).approvals.decide({ requestId, decision: 'approve' })
      // Step 1 of 2 is decided; the last step still isn't, so the request can't issue the PO.
      await refusedBy(
        tx,
        'purchase_orders_approved_by_engine',
        approveRaw(po.id, w.org.owner.id, 'rule', requestId),
      )
    }))

  it('refuses basis "rule" naming another PO’s request, or no request at all', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      const mine = await waiting(w)
      const other = await waiting(w)
      await w.as(w.aisha.user).approvals.decide({ requestId: other.requestId, decision: 'approve' })
      await w.as(w.org.owner).approvals.decide({ requestId: other.requestId, decision: 'approve' })
      // `other` is approved for real; its request must not issue `mine`.
      await refusedBy(
        tx,
        'purchase_orders_approved_by_engine',
        approveRaw(mine.po.id, w.org.owner.id, 'rule', other.requestId),
      )
      await refusedBy(
        tx,
        'purchase_orders_approved_by_engine',
        approveRaw(mine.po.id, w.org.owner.id, 'rule', null),
      )
    }))

  it('refuses basis "no_rule" for a PO a rule covers, but not at exactly the threshold', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      const covered = await createPo(await w.ctxOf(w.kunle.user), cementPo(w), TODAY)
      await refusedBy(
        tx,
        'purchase_orders_approved_by_engine',
        approveRaw(covered.id, w.org.owner.id, 'no_rule', null),
      )
      // ₦5,000,000.00 exactly is not "over" ₦5,000,000, in the trigger as in matchRule.
      const plain = await createVendor(tx, w.org, {
        name: 'Lekki Building Supplies',
        vatRegistered: false,
      })
      await createRegistration(tx, w.org, plain, { expiresOn: '2099-06-30' })
      const exact = await createPo(
        await w.ctxOf(w.kunle.user),
        cementPo(w, {
          vendorId: plain.id,
          lines: [
            {
              phaseId: w.vg.phaseOf('substructure').id,
              kind: 'goods',
              description: 'Granite',
              unit: 'load',
              quantity: '1',
              rate: '5000000.00',
            },
          ],
        }),
        TODAY,
      )
      expect(exact.total).toBe('5000000.00')
      const error = await attempt(tx, (i) =>
        i.execute(approveRaw(exact.id, w.org.owner.id, 'no_rule', null)),
      )
      expect(error).toBeUndefined()
    }))

  it('issues exactly ₦5,000,000.00 at once and makes ₦5,000,000.01 wait, as the service sees it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      const plain = await createVendor(tx, w.org, {
        name: 'Lekki Building Supplies',
        vatRegistered: false,
      })
      await createRegistration(tx, w.org, plain, { expiresOn: '2099-06-30' })
      const maker = await w.ctxOf(w.kunle.user)
      const send = async (rate: string) => {
        const po = await createPo(
          maker,
          cementPo(w, {
            vendorId: plain.id,
            lines: [
              {
                phaseId: w.vg.phaseOf('substructure').id,
                kind: 'goods',
                description: 'Granite',
                unit: 'load',
                quantity: '1',
                rate,
              },
            ],
          }),
          TODAY,
        )
        return sendPo(
          maker,
          { id: po.id, expectedVersion: po.version, reason: 'Needed on site' },
          TODAY,
        )
      }
      expect((await send('5000000.00')).outcome).toBe('approved')
      expect((await send('5000000.01')).outcome).toBe('waiting')
    }))

  it('follows the company’s own rules over the organization-wide ones, in the trigger and the service', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      // Victoria Gardens Dev. Ltd has its own, higher threshold: ₦21.07m is not over ₦50m.
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '50000000.00',
        steps: [['owner']],
        entityIds: [w.victoria.id],
      })
      const maker = await w.ctxOf(w.kunle.user)
      const po = await createPo(maker, cementPo(w), TODAY)
      const out = await sendPo(
        maker,
        { id: po.id, expectedVersion: po.version, reason: 'Needed on site' },
        TODAY,
      )
      expect(out.outcome).toBe('approved')
      expect(out.po.approvalBasis).toBe('no_rule')
    }))

  it('keeps an approved PO approved: the same raw approval a second time and a version bump both fail', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const bump = await attempt(tx, (i) =>
        i.update(purchaseOrders).set({ version: 99 }).where(eq(purchaseOrders.id, po.id)),
      )
      expect(isGuardViolation(bump, 'purchase_orders_fixed_after_draft')).toBe(true)
      const reapproved = await attempt(tx, (i) =>
        i
          .update(purchaseOrders)
          .set({ approvedAt: new Date(), approvalBasis: 'no_rule' })
          .where(eq(purchaseOrders.id, po.id)),
      )
      expect(isGuardViolation(reapproved, 'purchase_orders_fixed_after_draft')).toBe(true)
    }))
})
