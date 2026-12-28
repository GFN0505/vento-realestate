import { addFxRateInput, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { addFxRate } from '@/modules/ledger/fx/rates'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's FX rate (Finance slice 7 plan §9 "Seed"): the CBN GBP rate Chidi Eze's sale
// was priced at (₦1,960.000000, `cbn_official`, dated the sale's rate date), added by Aisha through
// the real service so it is audited once. USD and EUR get none, and nothing is revalued: 31 Dec
// 2026 can't have a rate until that day. A fictional demo value, not a statutory one; which CBN
// figure is "official" is the accountant's to confirm (plan Q1). Idempotent: a live rate already
// there for that currency, day and source is left alone.

export type FxSeedInput = { organizationId: string; aisha: Person; storage: Storage }

/** How many rates this run added (0 or 1). */
export type FxSeedResult = { rates: number }

type SaleRate = { rate: string; date: string }

/** Chidi's sale: the organization's GBP sale at a CBN rate, the oldest if there are more. */
async function saleRate(db: DbOrTx, organizationId: string): Promise<SaleRate | null> {
  const { rows } = await db.execute<SaleRate>(sql`
    select fx_rate::text as rate, fx_rate_date::text as date from subscriptions
    where organization_id = ${organizationId} and currency = 'GBP'
      and fx_rate_source = 'cbn_official' and fx_rate is not null
    order by created_at, id
    limit 1
  `)
  return rows[0] ?? null
}

export async function seedFx(db: DbOrTx, input: FxSeedInput): Promise<FxSeedResult> {
  const sale = await saleRate(db, input.organizationId)
  if (!sale) return { rates: 0 }
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from fx_rates
    where organization_id = ${input.organizationId} and currency = 'GBP'
      and rate_date = ${sale.date} and source = 'cbn_official' and withdrawn_at is null
  `)
  if (Number(rows[0]?.n ?? 0) > 0) return { rates: 0 }
  const aisha = await seedContextOf(db, { ...input, grace: input.aisha })
  await addFxRate(
    aisha,
    addFxRateInput.parse({
      currency: 'GBP',
      date: sale.date,
      rate: sale.rate,
      source: 'cbn_official',
      confirmJump: true,
    }),
    lagosTodayIso(),
  )
  return { rates: 1 }
}
