import { CLOSE_CHECK_TITLES, Decimal, paystackClearingText } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'
import { differences, heldOn, totalOf } from './sums'

// Paystack clearing at the close (Finance slice 13 plan §2 rule 11, spec item 3; decision 0092):
// per gateway (each Paystack account's own 1180 child), its ledger balance as at the span's last
// day against what Paystack still owed then from Vento's own records: Σ (charged − fees), or the
// credited amount while the fee is unknown, over naira transactions paid by then and not paid out
// by a settlement dated by then. It is done only when every gateway agrees, so **Mark explained**
// never clears it: a journal or a reversal that fixes 1180 does. Flagged settlements in the span
// are counted in the words. The two sums read the partial index on unsettled transactions and the
// settlements by date, never every transaction of the company.
//
// Money paid on or before the books' start is inside the opening balances (its receipt and fee are
// `covered`), so a gateway with such money still unsettled at the start differs by it until the
// accountant types Paystack's unsettled balance at the start on the gateway's 1180 child in the
// opening balances (owner, slice 13 Q1: the one control account openings take, 0129's trigger).

const MAX_ROWS = 5
const money = (d: Decimal) => d.toFixed(2)

type Gateway = { account_id: string; code: string; name: string; gateway_id: string }

async function gatewaysOf(tx: DbOrTx, scope: CheckScope): Promise<Gateway[]> {
  const r = await tx.execute<Gateway>(sql`
    select a.id as account_id, a.code, a.name, c.id as gateway_id
    from collection_accounts c
    join ledger_accounts a on a.organization_id = c.organization_id
      and a.collection_account_id = c.id
    where c.organization_id = ${scope.organizationId} and c.entity_id = ${scope.entityId}
      and c.kind = 'gateway'
    order by a.code`)
  return r.rows
}

/** What Paystack still owed as at `through`, per gateway collection account. */
async function unsettled(tx: DbOrTx, scope: CheckScope): Promise<Map<string, Decimal>> {
  const org = scope.organizationId
  // Paid by then: before the next Lagos midnight.
  const bound = sql`((${scope.span.through}::date + 1)::timestamp at time zone 'Africa/Lagos')`
  const owed = sql`case when t.fees is null then t.amount else t.charged_amount - t.fees end`
  const r = await tx.execute<{ gateway_id: string; owed: string }>(sql`
    select gateway_id, sum(owed)::text as owed from (
      select t.gateway_account_id as gateway_id, ${owed} as owed
      from paystack_transactions t
      where t.organization_id = ${org} and t.entity_id = ${scope.entityId}
        and t.settlement_id is null and t.paid_at < ${bound} and t.currency = 'NGN'
      union all
      select t.gateway_account_id, ${owed}
      from paystack_settlements s
      join paystack_transactions t on t.organization_id = s.organization_id
        and t.settlement_id = s.id
      where s.organization_id = ${org} and s.entity_id = ${scope.entityId}
        and s.settled_on > ${scope.span.through} and t.paid_at < ${bound} and t.currency = 'NGN'
    ) x group by gateway_id`)
  return new Map(r.rows.map((x) => [x.gateway_id, new Decimal(x.owed)]))
}

async function flaggedIn(tx: DbOrTx, scope: CheckScope): Promise<number> {
  const r = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from paystack_settlements
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}
      and "check" <> 'agrees'
      and settled_on between ${scope.span.from} and ${scope.span.through}`)
  return r.rows[0]?.n ?? 0
}

/** The books less what Paystack owes: all short, all over, or (accounts disagreeing) neither. */
function leanOf(ds: readonly { difference: Decimal }[]): 'less' | 'more' | null {
  if (ds.length === 0) return null
  if (ds.every((d) => d.difference.isNegative())) return 'less'
  if (ds.every((d) => d.difference.isPositive())) return 'more'
  return null
}

async function paystackClearing(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const gateways = await gatewaysOf(tx, scope)
  const owed = await unsettled(tx, scope)
  const ledger = new Map<string, Decimal>()
  const records = new Map<string, Decimal>()
  for (const g of gateways) {
    // Credit less debit; clearing is an asset, so its balance is the negation.
    const held = await heldOn(tx, {
      organizationId: scope.organizationId,
      entityId: scope.entityId,
      accountId: g.account_id,
      through: scope.span.through,
    })
    ledger.set(g.gateway_id, held.negated())
    records.set(g.gateway_id, owed.get(g.gateway_id) ?? new Decimal(0))
  }
  const ds = differences(ledger, records)
  const total = totalOf(ds)
  const flagged = await flaggedIn(tx, scope)
  const labels = new Map(gateways.map((g) => [g.gateway_id, `${g.code} ${g.name}`]))
  return {
    state: ds.length === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.paystack_clearing,
    detail: paystackClearingText(scope.span.through, money(total), ds.length, flagged, leanOf(ds)),
    count: ds.length,
    amount: money(total),
    rows: ds.slice(0, MAX_ROWS).map((d) => ({
      label: labels.get(d.key) ?? 'Paystack',
      amount: money(d.difference),
      subscriptionId: null,
    })),
    more: Math.max(0, ds.length - MAX_ROWS),
    link: { kind: 'paystack_settlements', entityId: scope.entityId },
  }
}

/** A company with a Paystack gateway (any connection it ever had keeps its gateway). */
async function hasGateway(tx: DbOrTx, scope: CheckScope): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from collection_accounts
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}
      and kind = 'gateway' limit 1`)
  return r.rows.length > 0
}

/**
 * Not gated by `finance.paystack`: money Paystack moved is checked whatever the flag says (0064),
 * for every company with a gateway. The page's link to the settlements stays gated.
 */
export const PAYSTACK_CLEARING_CHECK: CloseCheckDef = {
  key: 'paystack_clearing',
  feature: null,
  applies: hasGateway,
  run: paystackClearing,
}
