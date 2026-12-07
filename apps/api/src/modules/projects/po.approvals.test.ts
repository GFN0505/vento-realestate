import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  auditEvents,
  materialRates,
  purchaseOrders,
  statutoryRules,
  vendorProfiles,
} from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createApprovalRule, createRegistration } from '@/test/factories'
import { createPo, sendPo, updatePo } from './po.service'
import { getPo } from './po-read'
import { cementPo, defaultPoRules, procurementWorld, TODAY } from './procurement.test-world'

// projects.po.approve through the real services (plan §7): Kunle drafts and sends; the default
// rules send ₦21,070,000 to Aisha (Finance) then Olumide (Owner), and anything over ₦5m to
// Aisha alone. Under ₦5m a PO is issued at once.

const REASON = 'Substructure pour next week'

async function world(tx: DbOrTx) {
  const w = await procurementWorld(tx)
  await defaultPoRules(tx, w.org)
  const maker = await w.ctxOf(w.kunle.user)
  const decide = (user: typeof w.aisha.user, requestId: string, comment?: string) =>
    w.as(user).approvals.decide({
      requestId,
      decision: comment ? 'reject' : 'approve',
      ...(comment && { comment }),
    })
  return { ...w, maker, decide }
}

type World = Awaited<ReturnType<typeof world>>

/** Drafts a PO of `quantity` bags at ₦9,800 and sends it for approval. */
async function sent(w: World, quantity = '2000') {
  const po = await createPo(w.maker, cementPo(w, { quantity }), TODAY)
  const out = await sendPo(
    w.maker,
    { id: po.id, expectedVersion: po.version, reason: REASON },
    TODAY,
  )
  return { po, out, requestId: out.po.waiting?.requestId ?? '' }
}

const poRow = async (w: World, id: string) =>
  (await w.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)))[0]

const poRates = (w: World) =>
  w.tx.select().from(materialRates).where(eq(materialRates.source, 'po'))

describe('projects.po.approve', () => {
  it('issues a PO under ₦5,000,000 at once, audited with no approval needed', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { out, po } = await sent(w, '400')
      // 400 × ₦9,800 = ₦3,920,000 + VAT ₦294,000.
      expect(out).toMatchObject({ outcome: 'approved', notice: `${po.reference} issued` })
      expect(out.po).toMatchObject({
        status: 'approved',
        approvalBasis: 'no_rule',
        total: '4214000.00',
        approvedBy: [],
        waiting: null,
        can: { download: true, edit: false, send: false },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.po.approved'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        reference: po.reference,
        noRule: true,
        ratesAdded: 1,
      })
    }))

  it('waits for Finance then the owner on ₦21,070,000, changing nothing until the last', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { out, requestId, po } = await sent(w)
      expect(out).toMatchObject({ outcome: 'waiting', notice: 'Sent to Aisha Bello for approval' })
      expect(out.po).toMatchObject({ status: 'draft', waiting: { waitingOn: 'Aisha Bello' } })
      await w.decide(w.aisha.user, requestId)
      const between = await getPo(w.maker, po.id)
      expect(between).toMatchObject({ status: 'draft', waiting: { waitingOn: 'Olumide Bankole' } })
      expect(await poRates(w)).toEqual([])
      await w.decide(w.org.owner, requestId)
      const done = await getPo(w.maker, po.id)
      expect(done).toMatchObject({ status: 'approved', approvalBasis: 'rule', waiting: null })
      expect(done.approvedBy.map((a) => a.name)).toEqual(['Aisha Bello', 'Olumide Bankole'])
      expect((await poRow(w, po.id))?.approvedByUserId).toBe(w.org.owner.id)
    }))

  it('shows approvers the lines, VAT, total and the phase budget left after this PO', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w)
      const detail = await w.as(w.aisha.user).approvals.get({ id: requestId })
      expect(detail).toMatchObject({
        title: `${po.reference} · 2,000 bags · Cement 42.5R · BUA Distributors Ltd`,
        approveLabel: 'Approve ₦21,070,000 PO',
        entity: { id: w.victoria.id },
      })
      expect(detail.summary.amount).toEqual({
        value: '21070000.00',
        currency: 'NGN',
        ngnValue: '21070000.00',
      })
      const rows = Object.fromEntries(detail.summary.changes.map((c) => [c.field, c.after]))
      expect(rows).toMatchObject({
        'Line 1': '2,000 bags · Cement 42.5R × ₦9,800 = ₦19,600,000 · ₦1,200 above BoQ',
        Subtotal: '₦19,600,000',
        'VAT 7.5%': '₦1,470,000',
        Total: '₦21,070,000',
        Registration: 'COREN · expires 30 Jun 2099',
        // ₦158,240,000 of cement in the BoQ, less this PO before VAT.
        'Substructure budget': '₦138,640,000 left after this PO',
      })
    }))

  it('writes po rates on approval, the library rate captured before them', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w)
      await w.decide(w.aisha.user, requestId)
      await w.decide(w.org.owner, requestId)
      const detail = await getPo(w.maker, po.id)
      // The cement line carries the BoQ's material; the library said ₦9,800 before this PO.
      expect(detail.lines[0]).toMatchObject({ libraryRate: '9800.00', rate: '9800.00' })
      const [rate] = await poRates(w)
      expect(rate).toMatchObject({
        materialId: w.cement.id,
        rate: '9800.00',
        vendorId: w.bua.id,
        supplierName: 'BUA Distributors Ltd',
        purchaseOrderLineId: detail.lines[0]?.id,
        enteredByUserId: w.kunle.user.id,
      })
    }))

  it('leaves a rejected PO a draft with the comment, until it is edited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w)
      await w.decide(w.aisha.user, requestId, 'Use Lekki Building Supplies')
      const rejected = await getPo(w.maker, po.id)
      expect(rejected).toMatchObject({
        status: 'draft',
        waiting: null,
        lastDecision: {
          outcome: 'rejected',
          by: 'Aisha Bello',
          comment: 'Use Lekki Building Supplies',
        },
        can: { edit: true, send: true },
      })
      const edited = await updatePo(
        w.maker,
        { id: po.id, expectedVersion: rejected.version, paymentTerms: '30 days' },
        TODAY,
      )
      expect(edited.lastDecision).toBeNull()
    }))

  it('refuses edits and a second send while the request waits', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { out, po } = await sent(w)
      const version = out.po.version
      await expect(
        updatePo(w.maker, { id: po.id, expectedVersion: version, paymentTerms: 'Cash' }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'waiting_for_approval' } })
      await expect(
        sendPo(w.maker, { id: po.id, expectedVersion: version, reason: REASON }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'waiting_for_approval' } })
    }))

  it('expires the request when the VAT rule changed before the approval', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w, '600')
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('statutory_rules:vat.standard_rate:NG', 0))`,
      )
      await tx
        .update(statutoryRules)
        .set({ effectiveTo: '2026-12-01' })
        .where(and(eq(statutoryRules.code, 'vat.standard_rate'), sql`effective_to is null`))
      await tx.insert(statutoryRules).values({
        code: 'vat.standard_rate',
        value: '10.0000',
        unit: 'percent',
        effectiveFrom: '2026-12-01',
        source: 'A test change of rate',
      })
      await expect(w.decide(w.aisha.user, requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      expect((await poRow(w, po.id))?.status).toBe('draft')
    }))

  it('expires the request when the vendor’s registration expired meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w, '600')
      await createRegistration(tx, w.org, w.bua, { body: 'corbon', expiresOn: '2020-06-30' })
      await expect(w.decide(w.aisha.user, requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await poRow(w, po.id))?.status).toBe('draft')
    }))

  it('never lets the maker approve their own PO', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId } = await sent(w, '600')
      await expect(w.decide(w.kunle.user, requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
    }))

  it('refuses before saving anything when nobody else can approve', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      // A rule naming HR, which nobody here holds.
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '5000000.00',
        steps: [['hr']],
      })
      const kunle = await w.ctxOf(w.kunle.user)
      const po = await createPo(kunle, cementPo(w), TODAY)
      await expect(
        sendPo(kunle, { id: po.id, expectedVersion: po.version, reason: REASON }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
      expect(
        (await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)))[0],
      ).toMatchObject({ status: 'draft', version: po.version })
      expect(
        await tx.select().from(approvalRequests).where(eq(approvalRequests.subjectId, po.id)),
      ).toEqual([])
    }))

  it('refuses a raw update to approved outside the engine (the database guard)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPo(w.maker, cementPo(w), TODAY)
      const error = await tx
        .transaction((inner) =>
          inner.execute(sql`update purchase_orders set status = 'approved', approved_at = now(),
            approved_by_user_id = ${w.org.owner.id}, approval_basis = 'no_rule',
            issued_snapshot = '{}'::jsonb where id = ${po.id}`),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'purchase_orders_approved_by_engine')).toBe(true)
    }))
})

describe('projects.po.approve: who may approve (security M1)', () => {
  it('refuses before saving when the PO’s drafter is the only other approver', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '5000000.00',
        steps: [['project_manager']],
      })
      // Halima drafts; Kunle sends. The only project managers are the two of them.
      const po = await createPo(await w.ctxOf(w.halima.user), cementPo(w), TODAY)
      await expect(
        sendPo(
          await w.ctxOf(w.kunle.user),
          { id: po.id, expectedVersion: po.version, reason: REASON },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
    }))

  it('keeps out whoever changed the draft, with the reason they see', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '5000000.00',
        steps: [['owner', 'finance']],
      })
      const kunle = await w.ctxOf(w.kunle.user)
      const po = await createPo(kunle, cementPo(w), TODAY)
      const changed = await updatePo(
        await w.ctxOf(w.org.owner),
        { id: po.id, expectedVersion: po.version, paymentTerms: '30 days' },
        TODAY,
      )
      const out = await sendPo(
        kunle,
        { id: po.id, expectedVersion: changed.version, reason: REASON },
        TODAY,
      )
      const requestId = out.po.waiting?.requestId ?? ''
      await expect(
        w.as(w.org.owner).approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_eligible' },
        message: 'Drafted or changed this PO',
      })
      await w.as(w.aisha.user).approvals.decide({ requestId, decision: 'approve' })
      expect((await getPo(kunle, po.id)).status).toBe('approved')
    }))

  it('expires the request when the vendor was archived meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId, po } = await sent(w, '600')
      // Archive skipping the service (which refuses a vendor with a waiting PO).
      await tx
        .update(vendorProfiles)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(eq(vendorProfiles.contactId, w.bua.id))
      await expect(w.decide(w.aisha.user, requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await poRow(w, po.id))?.status).toBe('draft')
    }))
})
