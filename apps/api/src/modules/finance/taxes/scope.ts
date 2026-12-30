import { monthStart, type NigerianState, nextMonthStart } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { type Company, companyInScope, companyInScopeForRead } from '@/modules/ledger/seam'

// Taxes are kept per company (Finance slice 10 plan §6): a member sees the companies in their
// limit, and a member limited to projects sees none (NOT_FOUND, as bills, 0073). Reads take an
// archived company too (its WHT stays readable for tax); writes refuse it.

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

export type PeriodKey = {
  entityId: string
  /** "2026-12". */
  month: string
  authority: 'nrs' | 'state'
  state: NigerianState | null
}

/** The company of a Taxes call in the caller's scope; NOT_FOUND otherwise. */
export async function taxCompany(
  tx: DbOrTx,
  ctx: Ctx,
  entityId: string,
  o: { write: boolean },
): Promise<Company> {
  if (ctx.member.projectIds !== null) throw notFound()
  return o.write ? companyInScope(tx, ctx, entityId) : companyInScopeForRead(tx, ctx, entityId)
}

/** The period's first day and the next month's. */
export function periodBounds(key: Pick<PeriodKey, 'month'>) {
  const from = monthStart(key.month)
  return { from, to: nextMonthStart(from) }
}

/**
 * The payment `p` has WHT owed to the key's authority (and state). Every WHT line of a payment
 * goes to one authority (the payee decides it), so any line with an amount names it.
 */
export function owedTo(key: Pick<PeriodKey, 'authority' | 'state'>): SQL {
  const state =
    key.state === null ? sql`w.authority_state is null` : sql`w.authority_state = ${key.state}`
  return sql`exists (select 1 from bill_payment_wht w
    where w.organization_id = p.organization_id and w.payment_id = p.id and w.amount > 0
      and w.authority = ${key.authority} and ${state})`
}

/**
 * The remittance `alias` has no reversal row (decision 0086): "live". A reversed remittance
 * covers nothing, its payments are to remit again, and it counts nowhere as remitted.
 */
export const remittanceLive = (alias: string): SQL =>
  sql.raw(`not exists (select 1 from wht_remittance_reversals rv
    where rv.organization_id = ${alias}.organization_id and rv.remittance_id = ${alias}.id)`)

/**
 * The live remittance item covering payment `p`, if any, as a lateral row `cov` (remittance id,
 * paid on, reference): one whose remittance has no reversal row (0086). A payment is on one live
 * remittance at most (0115, 0117), so `limit 1` picks it.
 */
export const COVERED_BY = sql.raw(`left join lateral (
    select i.remittance_id, r.paid_on as remitted_on, r.reference
    from wht_remittance_items i
    join wht_remittances r on r.organization_id = i.organization_id and r.id = i.remittance_id
    where i.organization_id = p.organization_id and i.payment_id = p.id
      and not exists (select 1 from wht_remittance_reversals rv
        where rv.organization_id = r.organization_id and rv.remittance_id = r.id)
    limit 1
  ) cov on true`)
