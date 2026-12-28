import type { FxRateSource } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { TestOrg } from '@/test/factories'

// FX rates written straight to the table (Finance slice 7 plan §9), so the guards and the
// readers can be tested without the service, and the service's tests start from known rows.

export type TestRate = {
  currency?: 'USD' | 'GBP' | 'EUR'
  date: string
  rate: string
  source?: FxRateSource
  note?: string | null
  byUserId?: string
}

/** A live rate; returns its id. */
export async function addRateRow(db: DbOrTx, org: TestOrg, r: TestRate): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(sql`
    insert into fx_rates (organization_id, currency, rate_date, rate, source, note,
      entered_by_user_id)
    values (${org.id}, ${r.currency ?? 'GBP'}, ${r.date}, ${r.rate}, ${r.source ?? 'cbn_official'},
      ${r.note ?? null}, ${r.byUserId ?? org.owner.id})
    returning id
  `)
  const id = rows[0]?.id
  if (!id) throw new Error('no rate')
  return id
}

/** The rate row as stored, for checking what a write left. */
export async function rateRow(db: DbOrTx, organizationId: string, id: string) {
  const { rows } = await db.execute<{
    rate: string
    note: string | null
    version: number
    withdrawn_at: Date | string | null
    withdraw_reason: string | null
  }>(sql`select rate::text as rate, note, version, withdrawn_at, withdraw_reason from fx_rates
    where organization_id = ${organizationId} and id = ${id}`)
  return rows[0] ?? null
}

/** The audit events of `action` on the rate, oldest first. */
export async function rateAudits(db: DbOrTx, organizationId: string, id: string) {
  const { rows } = await db.execute<{
    action: string
    target_label: string
    before: unknown
    after: unknown
    metadata: Record<string, unknown> | null
  }>(sql`select action, target_label, before, after, metadata from audit_events
    where organization_id = ${organizationId} and target_id = ${id}
    order by created_at, id`)
  return rows
}
