import { addDays, lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { subscriptionEndings } from './schema'
import { seedEndings } from './seed-endings'
import { FEMI_ENDING } from './seed-endings-data'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's endings (Sales slice 7 plan §7): Lekki Pearl's terms, Femi Adebayo's
// defaulted sale with ₦13,800,000.00 of its refund left, and Yusuf Bello's offer with nothing
// received. Once only.

describe('seedEndings', { timeout: 240_000 }, () => {
  it('defaults Femi Adebayo through two approvals, pays part of his refund, and offers B-07', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      const input = {
        organizationId: w.org.id,
        grace: w.grace.user,
        aisha: w.aisha.user,
        owner: w.org.owner,
        storage: w.storage,
      }
      expect(await seedEndings(tx, input)).toEqual({
        terms: 1,
        ended: 1,
        refundPayments: 1,
        offered: 1,
      })
      expect(await seedEndings(tx, input)).toEqual({
        terms: 0,
        ended: 0,
        refundPayments: 0,
        offered: 0,
      })
      const today = lagosTodayIso()
      const grace = clientAs(tx, w.grace.user).client
      const subs = await grace.sales.subscriptions.list({ q: 'Femi Adebayo' })
      const femi = subs.items[0]
      expect(femi).toMatchObject({ status: 'defaulted', unit: { number: 'C-12' } })
      const detail = await grace.sales.subscriptions.get({ id: femi?.id ?? '' })
      expect(detail.ending).toMatchObject({
        kind: 'defaulted',
        reason: 'missed_payments',
        endedOn: addDays(today, -FEMI_ENDING.endedDaysAgo),
        byName: 'Grace Umeh',
        approvers: ['Aisha Bello', 'Olumide Bankole'],
      })
      expect(detail.money).toMatchObject({
        received: FEMI_ENDING.received,
        overdue: null,
        refund: {
          kept: FEMI_ENDING.kept,
          due: FEMI_ENDING.due,
          refunded: '10000000.00',
          outstanding: FEMI_ENDING.left,
        },
      })
      const refund = await clientAs(tx, w.aisha.user).client.finance.refunds.get({
        subscriptionId: femi?.id ?? '',
      })
      expect(refund).toMatchObject({
        received: FEMI_ENDING.received,
        termsPercent: '15.00',
        clause: '9.2',
        kept: FEMI_ENDING.kept,
        due: FEMI_ENDING.due,
      })
      const [ending] = await tx
        .select()
        .from(subscriptionEndings)
        .where(eq(subscriptionEndings.subscriptionId, femi?.id ?? ''))
      expect(ending?.approvalRequestId).not.toBeNull()
      const home = await clientAs(tx, w.aisha.user).client.finance.home({})
      expect(home.refundsDue).toEqual([
        expect.objectContaining({ buyerName: 'Femi Adebayo', outstanding: FEMI_ENDING.left }),
      ])
      // Femi's default isn't overdue any more: only Tunde Bakare is chased.
      expect((await grace.sales.overdue.list({})).items.map((i) => i.buyer.name)).not.toContain(
        'Femi Adebayo',
      )
      const yusuf = (await grace.sales.subscriptions.list({ q: 'Yusuf Bello' })).items[0]
      expect(yusuf).toMatchObject({ status: 'offered', unit: { number: 'B-07' } })
      const q = await grace.sales.subscriptions.endQuote({
        subscriptionId: yusuf?.id ?? '',
        kind: 'cancelled',
      })
      expect(q).toMatchObject({ received: '0.00', can: { atOnce: true }, blockers: [] })
    }))
})
