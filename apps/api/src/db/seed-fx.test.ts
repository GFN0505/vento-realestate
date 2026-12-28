import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { rateUses } from '@/modules/ledger/fx/rates-used'
import { withRollback } from '@/test/db'
import { seedFx } from './seed-fx'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's FX rate (seed-fx.ts): the CBN GBP rate Chidi's sale was priced at, added
// once by Aisha through the real service, audited once, and shown as used by his sale.

describe('seedFx', { timeout: 180_000 }, () => {
  it('adds the CBN GBP rate of Chidi’s sale once, audited, and used by it', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      const input = { organizationId: w.org.id, aisha: w.aisha.user, storage: w.storage }
      expect(await seedFx(tx, input)).toEqual({ rates: 1 })
      expect(await seedFx(tx, input)).toEqual({ rates: 0 })

      const { rows } = await tx.execute<{
        id: string
        currency: string
        rate: string
        source: string
        date: string
        entered_by_user_id: string
        sale_date: string
      }>(sql`
        select f.id, f.currency, f.rate::text as rate, f.source::text as source,
          f.rate_date::text as date, f.entered_by_user_id,
          (select s.fx_rate_date::text from subscriptions s
            where s.organization_id = f.organization_id and s.currency = 'GBP'
            order by s.created_at limit 1) as sale_date
        from fx_rates f where f.organization_id = ${w.org.id}`)
      expect(rows).toHaveLength(1)
      const [rate] = rows
      expect(rate).toMatchObject({
        currency: 'GBP',
        rate: '1960.000000',
        source: 'cbn_official',
        entered_by_user_id: w.aisha.user.id,
      })
      expect(rate?.date).toBe(rate?.sale_date)

      const audits = await tx.execute<{ action: string }>(sql`select action from audit_events
        where organization_id = ${w.org.id} and target_type = 'fx_rate'`)
      expect(audits.rows.map((a) => a.action)).toEqual(['finance.fx_rate.added'])

      const use = (await rateUses(tx, w.org.id, [rate?.id ?? ''])).get(rate?.id ?? '')
      expect(use?.count).toBeGreaterThanOrEqual(1)
      expect(use?.first).toMatch(/^(RCT|SUB)-/)
    }))
})
