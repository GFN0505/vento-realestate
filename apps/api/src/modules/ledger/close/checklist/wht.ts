import {
  CLOSE_CHECK_TITLES,
  Decimal,
  type NigerianState,
  type PostingRole,
  WHT_OVERDUE_TITLE,
  type WhtPeriodFigure,
  whtAuthorityLabel,
  whtPayableText,
  whtPeriodRow,
  whtToRemitText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { dueDates, dueReader } from '@/platform/wht-due'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'
import { differences, heldBy, type RoleAccount, roleAccounts, totalOf, vendorNames } from './sums'

// WHT at the close (Finance slice 10 plan §5 "Close checklist"), both as at the span's last day:
//   * WHT ready to remit (spec item 6): open when a period due on or before that day still had
//     WHT left that day, or a payment reversal with WHT waits on a payment dated in the span;
//     otherwise done, with what the span's own periods leave and when it is due.
//   * WHT payable (spec item 8): 2310 and 2315 per vendor, moved since the start, against the
//     payments' WHT paid by then and not reversed by then, less the items of remittances paid by
//     then and not reversed by then (decision 0086). Opening balances sit on the start date, so they are outside the movement; anything
//     else typed onto 2310 or 2315 for a vendor is a difference.
// Due dates are the rule's (decision 0085); a period with no rule is never called overdue.

const MAX_ROWS = 5

type Period = {
  month: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  left: string
}

/** A remittance `r` counts as at `t`: paid on or before it, and not reversed on or before it. */
const liveAsAt = (t: string) => sql`r.paid_on <= ${t}
  and not exists (select 1 from wht_remittance_reversals v
    where v.organization_id = r.organization_id and v.remittance_id = r.id and v.reversed_on <= ${t})`

/**
 * The months with WHT left as at `through`, from the three sums alone (the partial index on
 * payments carries the amount, as the Taxes page's): payments paid on or before it, less those
 * reversed on or before it, less remittances that count as at it. Exact per month because a
 * remittance covers whole live payments of its month paid on or before its day, and a covered
 * payment is never reversed (0085, 0115): a month whose sums agree has every payment covered.
 * One exception (0086): a remittance reversed after `through` and the one recorded again in its
 * place, dated before, both count as at `through` and cover the same payments twice. So any month
 * with a remittance reversed after `through` is taken as well; the lines below are exact there.
 * Read once per checklist run; both WHT checks look only inside these months.
 */
async function openMonthsAsAt(tx: DbOrTx, scope: CheckScope): Promise<string[]> {
  const t = scope.span.through
  const org = scope.organizationId
  const result = await tx.execute<{ month: string }>(sql`
    with paid as (
      select date_trunc('month', p.paid_on)::date as month, sum(p.wht_amount) as amount
      from bill_payments p
      where p.organization_id = ${org} and p.entity_id = ${scope.entityId}
        and p.wht_amount > 0 and p.paid_on <= ${t}
      group by 1
    ), gone as (
      select date_trunc('month', p.paid_on)::date as month, sum(p.wht_amount) as amount
      from bill_payment_reversals v
      join bill_payments p on p.organization_id = v.organization_id and p.id = v.payment_id
      where v.organization_id = ${org} and p.entity_id = ${scope.entityId}
        and p.wht_amount > 0 and v.reversed_on <= ${t}
      group by 1
    ), remitted as (
      select r.period_month as month, sum(r.amount) as amount
      from wht_remittances r
      where r.organization_id = ${org} and r.entity_id = ${scope.entityId} and ${liveAsAt(t)}
      group by 1
    ), reversed_since as (
      select distinct r.period_month as month
      from wht_remittance_reversals v
      join wht_remittances r on r.organization_id = v.organization_id and r.id = v.remittance_id
      where v.organization_id = ${org} and v.entity_id = ${scope.entityId}
        and v.reversed_on > ${t} and r.paid_on <= ${t}
    )
    select paid.month::text as month from paid
    left join gone on gone.month = paid.month
    left join remitted on remitted.month = paid.month
    where paid.amount - coalesce(gone.amount, 0) > coalesce(remitted.amount, 0)
      or paid.month in (select month from reversed_since)
    order by paid.month`)
  return result.rows.map((r) => r.month)
}

const monthsRead = new WeakMap<CheckScope, Promise<string[]>>()
const openMonthsOnce = (tx: DbOrTx, scope: CheckScope) => {
  let p = monthsRead.get(scope)
  if (!p) {
    p = openMonthsAsAt(tx, scope)
    monthsRead.set(scope, p)
  }
  return p
}

/**
 * The open months' WHT lines still owed as at `through`, per month, authority and vendor: each
 * live payment's lines (paid on or before it, not reversed on or before it) with no item of a
 * remittance that counts as at it (paid on or before it, not reversed on or before it, 0086).
 */
async function owedLines(tx: DbOrTx, scope: CheckScope, months: readonly string[]) {
  const t = scope.span.through
  const [first, last] = [months[0], months.at(-1)]
  if (!first || !last) return []
  const result = await tx.execute<Period & { vendor_id: string }>(sql`
    select date_trunc('month', p.paid_on)::date::text as month, w.authority::text as authority,
      w.authority_state, p.vendor_id, sum(w.amount)::text as left
    from bill_payments p
    join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
    where p.organization_id = ${scope.organizationId} and p.entity_id = ${scope.entityId}
      and p.wht_amount > 0 and p.paid_on >= ${first}::date
      and p.paid_on < (${last}::date + interval '1 month')::date and p.paid_on <= ${t}
      and date_trunc('month', p.paid_on)::date = any(${`{${months.join(',')}}`}::date[])
      and w.amount > 0
      and not exists (select 1 from bill_payment_reversals v
        where v.organization_id = p.organization_id and v.payment_id = p.id
          and v.reversed_on <= ${t})
      and not exists (select 1 from wht_remittance_items i
        join wht_remittances r on r.organization_id = i.organization_id and r.id = i.remittance_id
        where i.organization_id = p.organization_id and i.payment_id = p.id and ${liveAsAt(t)})
    group by 1, 2, 3, 4
    order by 1, 2, 3, 4`)
  return result.rows
}

const owedRead = new WeakMap<CheckScope, Promise<(Period & { vendor_id: string })[]>>()
const owedOnce = (tx: DbOrTx, scope: CheckScope) => {
  let p = owedRead.get(scope)
  if (!p) {
    p = openMonthsOnce(tx, scope).then((months) => owedLines(tx, scope, months))
    owedRead.set(scope, p)
  }
  return p
}

/** Per month and authority, the WHT left as at `through`. */
async function leftAsAt(tx: DbOrTx, scope: CheckScope): Promise<Period[]> {
  const out = new Map<string, Period>()
  for (const r of await owedOnce(tx, scope)) {
    const key = `${r.month}:${r.authority}:${r.authority_state ?? ''}`
    const now = out.get(key)
    out.set(key, {
      month: r.month,
      authority: r.authority,
      authority_state: r.authority_state,
      left: now ? new Decimal(now.left).plus(r.left).toFixed(2) : r.left,
    })
  }
  return [...out.values()]
}

/** Reversals with WHT waiting for approval on payments dated in the span. */
async function reversalsWaiting(tx: DbOrTx, scope: CheckScope): Promise<number> {
  const result = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n
    from approval_requests r
    join bill_payments p on p.organization_id = r.organization_id and p.id = r.subject_id
    where r.organization_id = ${scope.organizationId}
      and r.action_key = 'finance.bill_payment.reverse' and r.subject_type = 'bill_payment'
      and r.status = 'pending' and r.expires_at > now() and p.entity_id = ${scope.entityId}
      and p.wht_amount > 0 and p.paid_on between ${scope.span.from} and ${scope.span.through}`)
  return result.rows[0]?.n ?? 0
}

async function whtToRemit(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const left = await leftAsAt(tx, scope)
  const dates = await dueDates(dueReader(tx), left)
  const figures: WhtPeriodFigure[] = left.map((p) => ({
    month: p.month,
    authorityLabel: whtAuthorityLabel(p.authority, p.authority_state),
    amount: p.left,
    dueOn: dates.get(`${p.authority}:${p.month}`)?.dueOn ?? null,
  }))
  const through = scope.span.through
  const isOverdue = (f: WhtPeriodFigure): f is WhtPeriodFigure & { dueOn: string } =>
    f.dueOn !== null && f.dueOn <= through
  const overdue = figures.filter(isOverdue)
  // Everything else left: the span's own periods, and an earlier one with no due-date rule
  // (never called overdue, never left out).
  const current = figures.filter((f) => !isOverdue(f))
  const waiting = await reversalsWaiting(tx, scope)
  const open = overdue.length > 0 || waiting > 0
  const amount = overdue.reduce((t, f) => t.plus(f.amount), new Decimal(0))
  const shown = open ? overdue : current
  return {
    state: open ? 'open' : 'done',
    title: overdue.length > 0 ? WHT_OVERDUE_TITLE : CLOSE_CHECK_TITLES.wht_to_remit,
    detail: whtToRemitText(scope.span, overdue, waiting, current),
    count: open ? overdue.length + waiting : current.length,
    amount: (open ? amount : current.reduce((t, f) => t.plus(f.amount), new Decimal(0))).toFixed(2),
    rows: shown.slice(0, MAX_ROWS).map((f) => ({
      label: whtPeriodRow(f),
      amount: new Decimal(f.amount).toFixed(2),
      subscriptionId: null,
    })),
    more: Math.max(0, shown.length - MAX_ROWS),
    // Taxes for the company at the first overdue period, else the span's last month.
    link: {
      kind: 'taxes',
      entityId: scope.entityId,
      month: (overdue[0]?.month ?? through).slice(0, 7),
    },
  }
}

const ROLES: Record<'nrs' | 'state', PostingRole> = {
  nrs: 'wht_payable_federal',
  state: 'wht_payable_state',
}

/**
 * In the open months, WHT covered more than once as at `through` (0086: a remittance reversed
 * after it and the one recorded again in its place, dated before it), per authority and vendor:
 * each payment's lines once for every extra remittance. The ledger holds both remittances' debits
 * as at that day, so the control pair takes them both too.
 */
async function coveredTwice(tx: DbOrTx, scope: CheckScope, months: readonly string[]) {
  if (months.length === 0) return []
  const t = scope.span.through
  const result = await tx.execute<{
    authority: 'nrs' | 'state'
    vendor_id: string
    extra: string
  }>(sql`
    with twice as (
      select i.payment_id, count(*) - 1 as extra
      from wht_remittance_items i
      join wht_remittances r on r.organization_id = i.organization_id and r.id = i.remittance_id
      where r.organization_id = ${scope.organizationId} and r.entity_id = ${scope.entityId}
        and r.period_month = any(${`{${months.join(',')}}`}::date[]) and ${liveAsAt(t)}
      group by i.payment_id
      having count(*) > 1
    )
    select w.authority::text as authority, p.vendor_id, sum(w.amount * x.extra)::text as extra
    from twice x
    join bill_payments p on p.organization_id = ${scope.organizationId} and p.id = x.payment_id
    join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
    where w.amount > 0
    group by 1, 2`)
  return result.rows
}

/**
 * Per `account:vendor`: what is still owed as at the span's end (credit positive, as 2310 holds
 * it), each authority's under the account its role maps to. Posting roles may map both WHT roles
 * to one account (`ledger_posting_roles` keys on the role only), and then that account is held
 * against the vendor's total to both authorities.
 */
async function owedByVendor(
  tx: DbOrTx,
  scope: CheckScope,
  accountOf: (authority: 'nrs' | 'state') => string,
): Promise<Map<string, Decimal>> {
  const out = new Map<string, Decimal>()
  for (const r of await owedOnce(tx, scope)) {
    const key = `${accountOf(r.authority)}:${r.vendor_id}`
    out.set(key, (out.get(key) ?? new Decimal(0)).plus(r.left))
  }
  for (const r of await coveredTwice(tx, scope, await openMonthsOnce(tx, scope))) {
    const key = `${accountOf(r.authority)}:${r.vendor_id}`
    out.set(key, (out.get(key) ?? new Decimal(0)).minus(r.extra))
  }
  return out
}

async function whtPayable(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const roles = await roleAccounts(tx, scope.organizationId, Object.values(ROLES))
  const nrs = roles.get(ROLES.nrs)
  const accountOf = (authority: 'nrs' | 'state') => roles.get(ROLES[authority])?.id ?? ''
  // Each mapped account once, however many roles map to it.
  const accounts = new Map<string, RoleAccount>()
  for (const a of roles.values()) accounts.set(a.id, a)
  const ledger = new Map<string, Decimal>()
  for (const account of accounts.values()) {
    const held = await heldBy(tx, {
      organizationId: scope.organizationId,
      entityId: scope.entityId,
      accountId: account.id,
      through: scope.span.through,
      by: 'contact_id',
      // The movement since the start: the opening balance is dated the start itself.
      more: sql`l.entry_date > ${scope.startOn}`,
      entryJoin: false,
    })
    for (const [vendor, net] of held) ledger.set(`${account.id}:${vendor}`, net)
  }
  const ds = differences(ledger, await owedByVendor(tx, scope, accountOf))
  const split = (key: string) => {
    const at = key.indexOf(':')
    return { account: accounts.get(key.slice(0, at)), vendor: key.slice(at + 1) }
  }
  const names = await vendorNames(
    tx,
    scope.organizationId,
    ds.map((d) => split(d.key).vendor),
  )
  const total = totalOf(ds)
  const first = ds[0]
  const linked = (first && split(first.key).account) ?? nrs ?? null
  return {
    state: ds.length === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.wht_payable,
    detail: whtPayableText(ds.length, total.toFixed(2)),
    count: ds.length,
    amount: total.toFixed(2),
    rows: ds.slice(0, MAX_ROWS).map((d) => {
      const { account, vendor } = split(d.key)
      const name = names.get(vendor) ?? 'Not named'
      // The NRS account is the item's own; another (2315) is named on the row.
      return {
        label: account && account.id !== nrs?.id ? `${name} · ${account.code}` : name,
        amount: d.difference.toFixed(2),
        subscriptionId: null,
      }
    }),
    more: Math.max(0, ds.length - MAX_ROWS),
    link: linked
      ? {
          kind: 'account_ledger',
          entityId: scope.entityId,
          accountId: linked.id,
          accountCode: linked.code,
          accountName: linked.name,
          from: scope.span.from,
          to: scope.span.through,
        }
      : null,
  }
}

export const WHT_TO_REMIT_CHECK: CloseCheckDef = {
  key: 'wht_to_remit',
  feature: 'finance.tax',
  run: whtToRemit,
}

export const WHT_PAYABLE_CHECK: CloseCheckDef = {
  key: 'wht_payable',
  feature: 'finance.tax',
  run: whtPayable,
}
