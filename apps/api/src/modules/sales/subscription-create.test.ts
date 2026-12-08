import { addDays, Decimal } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  approvalRequests,
  auditEvents,
  buyerKyc,
  reservations,
  salesDocuments,
  scheduleRows,
  subscriptions,
  units,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createApprovalRule,
  createBuyer,
  createEncumbrance,
  createKyc,
  createPriceList,
} from '@/test/factories'
import { TODAY } from './sales.test-world'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Create a subscription (slice 3 plan §12 *Subscribe*): one transaction, the server's own figures,
// every refusal under the unit's lock, and the discount above the limit through the engine.

const consistent = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0], orgId: string) => {
  // Plan §12 *Consistency*: unit status matches its holds and sales.
  const { rows } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from units u
    where u.organization_id = ${orgId} and (
      (u.status = 'reserved' and not exists (select 1 from reservations r where r.unit_id = u.id and r.status = 'active')
        and not exists (select 1 from subscriptions s where s.unit_id = u.id and s.status = 'offered'))
      or (u.status = 'available' and (exists (select 1 from reservations r where r.unit_id = u.id and r.status = 'active')
        or exists (select 1 from subscriptions s where s.unit_id = u.id and s.status in ('offered', 'active', 'completed')))))`)
  return rows[0]?.n ?? -1
}

describe('sales.subscriptions.create', () => {
  it('makes the offer, its charges, schedule v1, the letter and the audits in one go', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const { client, mailer } = w.client(w.grace.user)
      // Grace reserved it first: the subscription converts her hold.
      const hold = await client.sales.reservations.create({
        unitId: a02,
        buyer: { contactId: w.adaeze.id },
      })
      const input = saleInput({
        unitId: a02,
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
      })
      const out = await client.sales.subscriptions.create(input)
      if (out.status !== 'created') throw new Error('expected created')
      expect(out.subscription).toMatchObject({
        number: 'SUB-0001',
        status: 'offered',
        contractPrice: '85000000.00',
        currency: 'NGN',
        percentPaid: 0,
      })
      expect(out.letter).toMatchObject({ number: 'LO-0001', emailed: 'sent' })
      const [sub] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, out.subscription.id))
      expect(sub).toMatchObject({ depositAmount: '25500000.00', months: 24, discountBasis: 'none' })
      const rows = await tx
        .select()
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, out.subscription.id))
      expect(rows).toHaveLength(25)
      expect(rows.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2)).toBe('85000000.00')
      const [unit] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(unit?.status).toBe('reserved')
      const [r] = await tx.select().from(reservations).where(eq(reservations.id, hold.id))
      expect(r).toMatchObject({ status: 'converted', subscriptionId: out.subscription.id })
      const [letter] = await tx
        .select()
        .from(salesDocuments)
        .where(eq(salesDocuments.subscriptionId, out.subscription.id))
      expect(letter).toMatchObject({ status: 'issued', version: 1, number: 1 })
      expect(letter?.fileId).not.toBeNull()
      // The email goes to the buyer only, from the company, with the letter attached.
      expect(mailer.messages).toHaveLength(1)
      expect(mailer.messages[0]).toMatchObject({
        to: 'adaeze.okonkwo@example.com',
        tag: 'sales_letter',
        fromName: 'Victoria Gardens Dev. Ltd',
      })
      expect(mailer.messages[0]?.subject).toContain('your letter of offer for Unit A-02')
      expect(mailer.messages[0]?.text).toContain('₦25,500,000.00')
      expect(mailer.messages[0]?.html).not.toContain('Vento Real Estate')
      expect(mailer.messages[0]?.attachments?.[0]?.name).toBe('LO-0001.pdf')
      const actions = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, w.org.id))
      expect(actions.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'sales.subscription.created',
          'sales.reservation.converted',
          'sales.schedule.created',
          'sales.document.issued',
          'sales.document.emailed',
        ]),
      )
      expect(await consistent(tx, w.org.id)).toBe(0)
    }))

  it('refuses prices_changed when the list differs, plan_changed on another digest, a retired plan', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const { client } = w.client(w.grace.user)
      const base = { unitId: a02, contactId: w.adaeze.id, priceListId: w.list.id, plan: w.plan24 }
      await expect(
        client.sales.subscriptions.create(saleInput({ ...base, listPrice: '84000000.00' })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'prices_changed', newListPrice: '85000000.00' },
      })
      const input = saleInput({ ...base, listPrice: '85000000.00' })
      await expect(
        client.sales.subscriptions.create({ ...input, scheduleDigest: `${input.scheduleDigest}x` }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'plan_changed' } })
      // The flow showed another list (a draft, or yesterday's): the current one is named.
      const draft = await createPriceList(tx, w.org, w.vg, {
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
      })
      await expect(
        client.sales.subscriptions.create({ ...input, priceListId: draft.id }),
      ).rejects.toMatchObject({ data: { reason: 'prices_changed', newListPrice: '85000000.00' } })
      // A retired plan is refused with its own words.
      await tx.execute(
        sql`update payment_plan_templates set retired_at = now(), retired_by_user_id = ${w.org.owner.id}, is_default = false where id = ${w.plan24.id}`,
      )
      await expect(client.sales.subscriptions.create(input)).rejects.toMatchObject({
        data: { reason: 'template_retired' },
      })
      expect(
        await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, w.org.id)),
      ).toHaveLength(0)
    }))

  it('fixes a GBP price with its rate, source and date, and the database pins it', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a03 = await w.unitId('A-03')
      const { client } = w.client(w.grace.user)
      const out = await client.sales.subscriptions.create(
        saleInput({
          unitId: a03,
          contactId: w.chidi.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
          currency: 'GBP',
          fx: { rate: '1960', source: 'cbn_official', date: TODAY },
          months: 12,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      const [sub] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, out.subscription.id))
      expect(sub).toMatchObject({
        currency: 'GBP',
        contractPriceNgn: '85000000.00',
        contractPrice: '43367.35',
        fxRate: '1960.000000',
        fxRateSource: 'cbn_official',
        fxRateDate: TODAY,
      })
      await expect(
        tx.execute(
          sql`update subscriptions set contract_price = 43367.40 where id = ${out.subscription.id}`,
        ),
      ).rejects.toThrow()
    }))

  it('takes 5% off on an outright plan and refuses a deposit below the stored minimum', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const c01 = await w.unitId('C-01')
      const { client } = w.client(w.grace.user)
      const out = await client.sales.subscriptions.create(
        saleInput({
          unitId: c01,
          contactId: w.adaeze.id,
          priceListId: w.list.id,
          listPrice: '98000000.00',
          plan: w.outright,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      expect(out.subscription.contractPrice).toBe('93100000.00')
      // The browser can't lower the minimum: the server reads the stored template.
      const a02 = await w.unitId('A-02')
      const input = saleInput({
        unitId: a02,
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: { ...w.plan24, depositMinPercent: '10.00' },
        depositPercent: '10',
      })
      await expect(client.sales.subscriptions.create(input)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'schedule_invalid' },
      })
    }))

  it('applies a discount within the limit at once', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const out = await w.client(w.grace.user).client.sales.subscriptions.create(
        saleInput({
          unitId: a02,
          contactId: w.adaeze.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
          discount: { kind: 'percent', value: '5.00', reason: 'early_bird', note: null },
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      expect(out.subscription.contractPrice).toBe('80750000.00')
      const [sub] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, out.subscription.id))
      expect(sub).toMatchObject({ discountBasis: 'within_limit', discountAmount: '4250000.00' })
    }))

  it('sends a discount above the limit for approval, holds the unit, and creates it when approved', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.discount.approve',
        steps: [['owner']],
      })
      const a02 = await w.unitId('A-02')
      const grace = w.client(w.grace.user).client
      const input = saleInput({
        unitId: a02,
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        discount: { kind: 'percent', value: '7', reason: 'repeat_buyer', note: null },
        approvalReason: 'Second unit for her family',
      })
      const out = await grace.sales.subscriptions.create(input)
      expect(out.status).toBe('pending_approval')
      if (out.status !== 'pending_approval') return
      expect(
        await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, w.org.id)),
      ).toHaveLength(0)
      const [hold] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.approvalRequestId, out.requestId))
      expect(hold).toMatchObject({ status: 'active', contactId: w.adaeze.id })
      // Another agent can't take the unit meanwhile; the maker can't approve her own request.
      await expect(
        grace.approvals.decide({ requestId: out.requestId, decision: 'approve' }),
      ).rejects.toBeTruthy()
      const owner = w.client(w.org.owner).client
      await owner.approvals.decide({ requestId: out.requestId, decision: 'approve' })
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.unitId, a02))
      expect(sub).toMatchObject({
        status: 'offered',
        discountBasis: 'approved',
        discountAmount: '5950000.00',
        discountApprovalRequestId: out.requestId,
        salesAgentUserId: w.grace.user.id,
      })
      const [converted] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.id, hold?.id ?? ''))
      expect(converted?.status).toBe('converted')
    }))

  it('releases the hold on rejection, and expires the request when the land became blocked', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.discount.approve',
        steps: [['owner']],
      })
      const grace = w.client(w.grace.user).client
      const owner = w.client(w.org.owner).client
      const ask = async (number: string) => {
        const out = await grace.sales.subscriptions.create(
          saleInput({
            unitId: await w.unitId(number),
            contactId: w.adaeze.id,
            priceListId: w.list.id,
            listPrice: '85000000.00',
            plan: w.plan24,
            discount: { kind: 'percent', value: '8', reason: 'repeat_buyer', note: null },
            approvalReason: 'Loyal buyer',
          }),
        )
        if (out.status !== 'pending_approval') throw new Error('expected pending')
        return out.requestId
      }
      const rejected = await ask('A-02')
      await owner.approvals.decide({ requestId: rejected, decision: 'reject', comment: 'Too much' })
      const [r] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.approvalRequestId, rejected))
      expect(r).toMatchObject({ status: 'released', releasedReason: 'discount_not_approved' })
      const [a02] = await tx
        .select({ status: units.status })
        .from(units)
        .where(eq(units.id, await w.unitId('A-02')))
      expect(a02?.status).toBe('available')

      const stale = await ask('A-03')
      await createEncumbrance(tx, w.org, w.plot, { type: 'court_order', blocksSales: true })
      await expect(
        owner.approvals.decide({ requestId: stale, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const [req] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, stale))
      expect(req?.status).toBe('expired')
      expect(
        await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, w.org.id)),
      ).toHaveLength(0)
      expect(await consistent(tx, w.org.id)).toBe(0)
    }))

  it('reopens a verified KYC whose ID has expired, and refuses a unit held for someone else', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      await tx
        .update(buyerKyc)
        .set({ idExpiresOn: addDays(TODAY, -1), idType: 'passport', idIssuingCountry: 'GB' })
        .where(eq(buyerKyc.contactId, w.chidi.id))
      const a02 = await w.unitId('A-02')
      const grace = w.client(w.grace.user).client
      await grace.sales.reservations.create({ unitId: a02, buyer: { contactId: w.adaeze.id } })
      await expect(
        grace.sales.subscriptions.create(
          saleInput({
            unitId: a02,
            contactId: w.chidi.id,
            priceListId: w.list.id,
            listPrice: '85000000.00',
            plan: w.plan24,
          }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'unit_taken' } })
      const a03 = await w.unitId('A-03')
      await grace.sales.subscriptions.create(
        saleInput({
          unitId: a03,
          contactId: w.chidi.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
        }),
      )
      const [k] = await tx
        .select({ status: buyerKyc.status })
        .from(buyerKyc)
        .where(eq(buyerKyc.contactId, w.chidi.id))
      expect(k?.status).toBe('pending')
      const reopened = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.kyc.reopened'),
          ),
        )
      expect(reopened).toHaveLength(1)
    }))

  it('creates an offer for a flagged buyer that never goes active on KYC', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const ebube = await createBuyer(tx, w.org, {
        name: 'Ebube Holdings',
        kind: 'company',
        rcNumber: 'RC 7788',
        email: null,
      })
      await createKyc(tx, w.org, ebube, { savedBy: w.grace.user, status: 'flagged' })
      const out = await w.client(w.grace.user).client.sales.subscriptions.create(
        saleInput({
          unitId: await w.unitId('A-02'),
          contactId: ebube.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      // No email on file: created, letter rendered, nothing sent.
      expect(out.letter.emailed).toBe('skipped')
      const detail = await w
        .client(w.org.owner)
        .client.sales.subscriptions.get({ id: out.subscription.id })
      expect(detail.checklist).toMatchObject({
        depositReceived: false,
        kycVerified: false,
        kycNeed: 'KYC not verified',
      })
    }))
})
