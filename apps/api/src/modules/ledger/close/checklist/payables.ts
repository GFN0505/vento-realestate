import { CLOSE_CHECK_TITLES, Decimal, tradePayablesText } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { lagosDay, uuidArray } from '../../openings/sql'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'
import { differences, heldBy, roleAccounts, totalOf } from './sums'

// Trade payables against open bills (Finance slice 8 plan §5 "Close checklist", spec item 8): 2100
// per vendor as at the span's last day against the bills open that day: approved, dated on or
// before it, and not voided on or before it, less payments paid on or before it and not reversed on
// or before it (decision 0084). Anything else on 2100 for a vendor, a journal typed straight onto
// it, is a difference. Done when every vendor agrees.

const MAX_ROWS = 5

/**
 * Per vendor: the open bills' totals as at `through`, less what payments paid on or before it
 * settled, unless reversed on or before it too (credit positive, as 2100 holds them). A voided
 * bill had no live payment when voided (0113), and its reversals are dated on or before the void.
 */
async function openBills(tx: DbOrTx, scope: CheckScope): Promise<Map<string, Decimal>> {
  const result = await tx.execute<{ vendor_id: string; open: string }>(sql`
    select b.vendor_id,
      (sum(b.total) - coalesce(sum((select sum(p.settled) from bill_payments p
        where p.organization_id = b.organization_id and p.bill_id = b.id
          and p.paid_on <= ${scope.span.through}
          and not exists (select 1 from bill_payment_reversals rv
            where rv.organization_id = p.organization_id and rv.payment_id = p.id
              and rv.reversed_on <= ${scope.span.through}))), 0))::text as open
    from vendor_bills b
    where b.organization_id = ${scope.organizationId} and b.entity_id = ${scope.entityId}
      and b.approved_at is not null and b.bill_date <= ${scope.span.through}
      and (b.voided_at is null or ${lagosDay('b.voided_at')} > ${scope.span.through})
    group by b.vendor_id`)
  return new Map(result.rows.map((r) => [r.vendor_id, new Decimal(r.open)]))
}

async function vendorNames(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  const real = ids.filter((id) => id !== '')
  if (real.length === 0) return new Map<string, string>()
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from contacts
    where organization_id = ${organizationId} and id = any(${uuidArray(real)})`)
  return new Map(result.rows.map((r) => [r.id, r.name]))
}

async function tradePayables(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const account =
    (await roleAccounts(tx, scope.organizationId, ['trade_payables'])).get('trade_payables') ?? null
  const ledger = account
    ? await heldBy(tx, {
        organizationId: scope.organizationId,
        entityId: scope.entityId,
        accountId: account.id,
        through: scope.span.through,
        by: 'contact_id',
      })
    : new Map<string, Decimal>()
  const ds = differences(ledger, await openBills(tx, scope))
  const names = await vendorNames(
    tx,
    scope.organizationId,
    ds.map((d) => d.key),
  )
  const total = totalOf(ds)
  return {
    state: ds.length === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.trade_payables,
    detail: tradePayablesText(ds.length, total.toFixed(2)),
    count: ds.length,
    amount: total.toFixed(2),
    rows: ds.slice(0, MAX_ROWS).map((d) => ({
      label: names.get(d.key) ?? 'Not named',
      amount: d.difference.toFixed(2),
      subscriptionId: null,
    })),
    more: Math.max(0, ds.length - MAX_ROWS),
    // Bills for the company, on To pay: the open bills this check holds 2100 against.
    link: { kind: 'bills', entityId: scope.entityId },
  }
}

export const TRADE_PAYABLES_CHECK: CloseCheckDef = {
  key: 'trade_payables',
  feature: 'finance.vendor_bills',
  run: tradePayables,
}
