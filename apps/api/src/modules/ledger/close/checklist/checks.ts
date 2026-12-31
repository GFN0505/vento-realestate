import {
  amlHoldsText,
  CLOSE_CHECK_TITLES,
  type CloseCheckKey,
  type ControlCheckKey,
  controlText,
  Decimal,
  openingEquityText,
  type PostingRole,
  subscriptionRef,
  suspenseText,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { uuidArray } from '../../openings/sql'
import { constructionSinceStart, controlRecords, goodsOnce } from './held'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'
import {
  bySize,
  type Difference,
  differences,
  heldBy,
  heldOn,
  type KeyColumns,
  type RoleAccount,
  roleAccounts,
  totalOf,
} from './sums'

// Seven of the eight R1 checks (Finance slice 6 plan §5 table, owner Q5); Between companies is
// between.ts. Each answers for one company as at the span's last day, from the ledger and the
// records, with Decimal sums, and links to the screen that explains it. A role the chart maps to
// no account can't hold anything, so its check is done.

const MAX_ROWS = 5
const money = (d: Decimal) => d.toFixed(2)
const title = (key: CloseCheckKey) => CLOSE_CHECK_TITLES[key]

function ledgerLink(scope: CheckScope, account: RoleAccount) {
  return {
    kind: 'account_ledger' as const,
    entityId: scope.entityId,
    accountId: account.id,
    accountCode: account.code,
    accountName: account.name,
    from: scope.span.from,
    to: scope.span.through,
  }
}

async function accountFor(tx: DbOrTx, scope: CheckScope, role: PostingRole) {
  return (await roleAccounts(tx, scope.organizationId, [role])).get(role) ?? null
}

/** (1) Receipts held for AML review, received in the span. */
async function amlHolds(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const result = await tx.execute<{ n: number; amount: string | null }>(sql`
    select count(*)::int as n, sum(amount_ngn)::text as amount from receipts
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}
      and status = 'held' and received_on between ${scope.span.from} and ${scope.span.through}`)
  const n = result.rows[0]?.n ?? 0
  const amount = new Decimal(result.rows[0]?.amount ?? 0)
  return {
    state: n === 0 ? 'done' : 'open',
    title: title('aml_holds'),
    detail: amlHoldsText(scope.span, n, money(amount)),
    count: n,
    amount: money(amount),
    rows: [],
    more: 0,
    link: { kind: 'held_receipts', entityId: scope.entityId },
  }
}

/** A balance that should be nil as at the span's end (suspense, opening balance equity). */
function nilBalance(key: 'suspense' | 'opening_equity', role: PostingRole) {
  return async (tx: DbOrTx, scope: CheckScope): Promise<CheckResult> => {
    const account = await accountFor(tx, scope, role)
    const balance = account
      ? await heldOn(tx, { ...scope, accountId: account.id, through: scope.span.through })
      : new Decimal(0)
    const detail =
      key === 'suspense'
        ? suspenseText(scope.span.through, money(balance))
        : openingEquityText(money(balance))
    return {
      state: balance.isZero() ? 'done' : 'open',
      title: title(key),
      detail,
      count: null,
      amount: money(balance),
      rows: [],
      more: 0,
      link: account ? ledgerLink(scope, account) : null,
    }
  }
}

/** A control check's answer from its differences, rows labelled by `labels`. */
function controlResult(
  key: ControlCheckKey,
  scope: CheckScope,
  ds: readonly Difference[],
  labels: ReadonlyMap<string, string>,
  account: RoleAccount | null,
  /** Rows keyed by sale: each row carries the sale's id. */
  bySale = false,
): CheckResult {
  const total = totalOf(ds)
  return {
    state: ds.length === 0 ? 'done' : 'open',
    title: title(key),
    detail: controlText(key, scope.span.through, ds.length, money(total)),
    count: ds.length,
    amount: money(total),
    rows: ds.slice(0, MAX_ROWS).map((d) => ({
      label: labels.get(d.key) ?? 'Not named',
      amount: money(d.difference),
      subscriptionId: bySale && d.key !== '' ? d.key : null,
    })),
    more: Math.max(0, ds.length - MAX_ROWS),
    link: account ? ledgerLink(scope, account) : null,
  }
}

async function saleLabels(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  const real = ids.filter((id) => id !== '')
  if (real.length === 0) return new Map<string, string>()
  const result = await tx.execute<{ id: string; number: number }>(sql`
    select id, number from subscriptions
    where organization_id = ${organizationId} and id = any(${uuidArray(real)})`)
  return new Map(result.rows.map((r) => [r.id, subscriptionRef(r.number)]))
}

/** "BUA Distributors Ltd · Victoria Gardens Phase 1", keyed `vendor:project` (or `project`). */
async function vendorProjectLabels(tx: DbOrTx, organizationId: string, keys: readonly string[]) {
  const ids = [...new Set(keys.flatMap((k) => k.split(':')).filter((id) => id !== ''))]
  if (ids.length === 0) return new Map<string, string>()
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from contacts where organization_id = ${organizationId} and id = any(${uuidArray(ids)})
    union all
    select id, name from projects where organization_id = ${organizationId} and id = any(${uuidArray(ids)})`)
  const names = new Map(result.rows.map((r) => [r.id, r.name]))
  return new Map(
    keys.map((k) => [
      k,
      k
        .split(':')
        .map((id) => names.get(id) ?? 'Not named')
        .join(' · '),
    ]),
  )
}

/**
 * (8) 2200 and 2210 per subscription, 2220 per refund (one per sale), 2120 per vendor and
 * project, and 1420's goods-received movements per project since the start. One pass over the
 * records and one grouped sum per account; the four answers share them (`controlChecks`).
 */
type Controls = Record<ControlCheckKey, CheckResult>

const merge = (a: Difference, b: Difference): Difference => ({
  key: a.key,
  ledger: a.ledger.plus(b.ledger),
  records: a.records.plus(b.records),
  difference: a.difference.plus(b.difference),
  // Off on 2200 and 2210 both: each counts in full, so the two never cancel in the total.
  size: a.size.plus(b.size),
})

async function controls(tx: DbOrTx, scope: CheckScope): Promise<Controls> {
  const org = scope.organizationId
  const through = scope.span.through
  const accounts = await roleAccounts(tx, org, [
    'contract_liability',
    'buyer_charges_held',
    'refunds_payable',
    'grni',
    'wip_construction',
  ])
  const { deliveries: ds, billed } = await goodsOnce(tx, scope)
  const records = await controlRecords(
    tx,
    { organizationId: org, entityId: scope.entityId, asAt: through },
    ds,
    billed,
  )
  const account = (role: PostingRole) => accounts.get(role) ?? null
  const on = (role: PostingRole) => account(role)?.id ?? null
  const sums = async (role: PostingRole, by: KeyColumns, more?: SQL) => {
    const accountId = on(role)
    if (!accountId) return new Map<string, Decimal>()
    return heldBy(tx, {
      organizationId: org,
      entityId: scope.entityId,
      accountId,
      through,
      by,
      more,
    })
  }
  const held = differences(await sums('contract_liability', 'subscription_id'), records.held)
  const charges = differences(await sums('buyer_charges_held', 'subscription_id'), records.charges)
  // Revaluation moves 2220 to the closing rate; the refunds are kept at their own rate, so the
  // comparison leaves revaluation entries out (decision 0078) and the revaluation check owns them.
  const refunds = differences(
    await sums(
      'refunds_payable',
      'subscription_id',
      sql`e.source_type not in ('fx_revaluation', 'opening_revaluation')`,
    ),
    records.refunds,
  )
  const goods = differences(await sums('grni', 'contact_id, project_id'), records.goods)
  // 1420 is debit positive, and only goods received since the start count (the opening 1420 was
  // typed from the old books; bills post their price differences and free project lines there,
  // and are left out here: Projects' actual cost stays at goods received, slice 8 Q12).
  const wip = await sums(
    'wip_construction',
    'project_id',
    sql`e.source_type = 'grn' and l.entry_date > ${scope.startOn}`,
  )
  const wipDebit = new Map([...wip].map(([k, v]) => [k, v.negated()]))
  const construction = differences(wipDebit, constructionSinceStart(ds, scope.startOn, through))
  // A sale off on both 2200 and 2210 is one sale: its differences add up (and stay listed even
  // if they cancel, since money sits on the wrong account).
  const sales = new Map<string, Difference>()
  for (const d of [...held, ...charges]) {
    const prev = sales.get(d.key)
    sales.set(d.key, prev ? merge(prev, d) : d)
  }
  const buyer = [...sales.values()].sort(bySize)
  const saleNames = await saleLabels(
    tx,
    org,
    [...buyer, ...refunds].map((d) => d.key),
  )
  const vp = await vendorProjectLabels(
    tx,
    org,
    [...goods, ...construction].map((d) => d.key),
  )
  return {
    buyer_money: controlResult(
      'buyer_money',
      scope,
      buyer,
      saleNames,
      account('contract_liability'),
      true,
    ),
    refunds_payable: controlResult(
      'refunds_payable',
      scope,
      refunds,
      saleNames,
      account('refunds_payable'),
      true,
    ),
    goods_not_billed: controlResult('goods_not_billed', scope, goods, vp, account('grni')),
    construction_cost: controlResult(
      'construction_cost',
      scope,
      construction,
      vp,
      account('wip_construction'),
    ),
  }
}

// The four control answers come from one pass; each check asks for its own, the first computes.
const pending = new WeakMap<CheckScope, Promise<Controls>>()
function controlsOnce(tx: DbOrTx, scope: CheckScope) {
  let p = pending.get(scope)
  if (!p) {
    p = controls(tx, scope)
    pending.set(scope, p)
  }
  return p
}

const control = (key: ControlCheckKey) => async (tx: DbOrTx, scope: CheckScope) =>
  (await controlsOnce(tx, scope))[key]

export const LEDGER_CHECKS: Record<
  Exclude<
    CloseCheckKey,
    | 'between_companies'
    | 'revaluation'
    | 'trade_payables'
    | 'goods_unbilled'
    | 'wht_to_remit'
    | 'wht_payable'
    | 'unmatched_open'
    | 'paystack_clearing'
    | 'bank_statements'
  >,
  CloseCheckDef
> = {
  aml_holds: { key: 'aml_holds', feature: null, run: amlHolds },
  suspense: { key: 'suspense', feature: null, run: nilBalance('suspense', 'suspense') },
  buyer_money: { key: 'buyer_money', feature: 'sales', run: control('buyer_money') },
  refunds_payable: { key: 'refunds_payable', feature: 'sales', run: control('refunds_payable') },
  goods_not_billed: {
    key: 'goods_not_billed',
    feature: 'projects.procurement',
    run: control('goods_not_billed'),
  },
  construction_cost: {
    key: 'construction_cost',
    feature: 'projects.procurement',
    run: control('construction_cost'),
  },
  opening_equity: {
    key: 'opening_equity',
    feature: null,
    run: nilBalance('opening_equity', 'opening_balance_equity'),
  },
}
