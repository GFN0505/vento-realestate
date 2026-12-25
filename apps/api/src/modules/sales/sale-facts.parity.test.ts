import { addDays } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createBuyer,
  createKyc,
  createMember,
  createOrganization,
} from '@/test/factories'
import { salesRescheduleWorld } from './reschedule/reschedule.test-world'
import { saleContactNames, unitContactNames } from './sale-contact-names'
import { saleFactsForAsk } from './sale-facts'
import { TODAY } from './sales.test-world'
import { saleInput } from './subscriptions.test-world'
import { getSubscription } from './subscriptions-read'

// Ask brick 2 (plan §11 *Parity*): a sale's facts for Ask are its page's figures, field by field,
// and nothing the page knows about the buyer, the agent or anyone else.

const T = { timeout: 60_000 }
const NEXT = addDays(TODAY, 30)

describe('saleFactsForAsk', T, () => {
  it("equals the sale page's figures, rescheduled and waiting, without any person", () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      await w.approved((await w.ask(sub, { months: 18, nextDueOn: NEXT })).requestId)
      await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const ctx = await contextFor(tx, w.aisha.user, w.org)
      const page = await getSubscription(ctx, sub, TODAY)
      const facts = await saleFactsForAsk(ctx, sub, TODAY)

      expect(facts).toMatchObject({
        id: page.id,
        reference: page.number,
        status: page.status,
        unit: { id: page.unit.id, number: page.unit.number, typeName: page.unitTypeName },
        project: page.project,
        entity: { id: page.entityId, name: page.entityName },
        currency: page.currency,
        contractPrice: page.contractPrice,
        contractPriceNgn: page.contractPriceNgn,
        fx: page.lines.fx,
        plan: { name: page.lines.planName, ...page.plan },
        subscribedOn: page.subscribedOn,
        imported: page.imported,
        allocated: page.allocated,
        rescheduled: page.rescheduled,
        scheduleVersion: 2,
        waitingForApproval: { ending: false, reschedule: true },
        ended: null,
      })
      const m = page.money
      expect(facts.money).toEqual({
        contractTotal: m.contractTotal,
        received: m.received,
        balance: m.balance,
        percentPaid: m.percentPaid,
        credit: m.credit,
        held: m.held,
        fullyPaid: m.fullyPaid,
        nextDue: m.nextDue,
        overdue: m.overdue && {
          amount: m.overdue.amount,
          oldestDueOn: m.overdue.oldestDueOn,
          days: m.overdue.days,
        },
        refund: null,
      })
      expect(facts.rescheduled).toEqual({ count: 1, lastOn: TODAY })
      // No buyer, agent, extender, discount note or reservation maker reaches Ask.
      const text = JSON.stringify(facts)
      for (const name of [page.buyer.name, page.salesAgentName, 'Grace Umeh', 'Adaeze']) {
        expect(text).not.toContain(name)
      }
      expect(text).not.toContain('@')
    }))

  it('reads a pound sale in pounds, with the naira contract price the page shows', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-03', [], { fx: '1960.00' })
      const ctx = await contextFor(tx, w.grace.user, w.org)
      const page = await getSubscription(ctx, sub, TODAY)
      const facts = await saleFactsForAsk(ctx, sub, TODAY)
      expect(facts).toMatchObject({
        currency: 'GBP',
        contractPrice: page.contractPrice,
        contractPriceNgn: page.contractPriceNgn,
        fx: { rate: page.lines.fx?.rate, source: 'cbn_official', date: TODAY },
        money: { received: page.money.received, balance: page.money.balance },
        scheduleVersion: 1,
        rescheduled: null,
      })
    }))

  it('reads an ended sale with its refund as the page does', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.paidSale('A-03')
      await w.endWithRefund(sub, 'cancelled')
      const ctx = await contextFor(tx, w.aisha.user, w.org)
      const page = await getSubscription(ctx, sub, TODAY)
      const facts = await saleFactsForAsk(ctx, sub, TODAY)
      expect(page.ending).not.toBeNull()
      expect(facts.status).toBe('cancelled')
      expect(facts.ended).toEqual({
        kind: page.ending?.kind,
        reason: page.ending?.reason,
        endedOn: page.ending?.endedOn,
      })
      expect(facts.money.refund).toEqual({
        due: page.money.refund?.due,
        refunded: page.money.refund?.refunded,
        outstanding: page.money.refund?.outstanding,
      })
      // The ending's Why? is free text: it goes through cleanReason in the history part only.
      expect(JSON.stringify(facts)).not.toContain(page.ending?.note ?? 'Test ending')
    }))

  it("is not found outside the person's company and in another organization, as the page", () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const kemi = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      const limited = await contextFor(tx, kemi.user, w.org)
      await expect(getSubscription(limited, sub)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(saleFactsForAsk(limited, sub)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      await expect(saleFactsForAsk(outsider, sub)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('sale and unit contact names', T, () => {
  it("are the buyer's, for the sale and its unit, and nothing from another organization", () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const ctx = await contextFor(tx, w.grace.user, w.org)
      expect(await saleContactNames(ctx, sub)).toEqual(['Adaeze Okonkwo'])
      expect(await unitContactNames(ctx, await w.unitId('A-02'))).toEqual(['Adaeze Okonkwo'])
      expect(await unitContactNames(ctx, await w.unitId('A-03'))).toEqual([])
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      expect(await saleContactNames(outsider, sub)).toEqual([])
      expect(await unitContactNames(outsider, await w.unitId('A-02'))).toEqual([])
    }))

  it("include a company buyer's KYC director", () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const company = await createBuyer(tx, w.org, { name: 'Okafor Homes Ltd', kind: 'company' })
      await createKyc(tx, w.org, company, { savedBy: w.grace.user, status: 'verified' })
      const out = await w.client(w.grace.user).client.sales.subscriptions.create(
        saleInput({
          unitId: await w.unitId('A-03'),
          contactId: company.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
          emailLetter: false,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      const ctx = await contextFor(tx, w.grace.user, w.org)
      expect(await saleContactNames(ctx, out.subscription.id)).toEqual([
        'Okafor Homes Ltd',
        'Ebube Nwosu',
      ])
    }))
})
