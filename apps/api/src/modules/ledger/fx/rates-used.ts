import { fxDayText, receiptRef, subscriptionRef } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Whether a listed rate was used (decision 0077): a receipt, sale, refund payment, opening balance
// line or journal draft line in the organization with the same currency, date, source and value,
// or a revaluation input that names it by key. Receipts and the rest copy the value, so the match
// is on all four; a record that typed another value for the same day doesn't count. One query
// for a page of rates (a union of one grouped join per kind), never one per rate. A discarded
// journal draft cites nothing any more. Opening rounds are never superseded (draft, sent or
// posted, each live), so every round's lines count.
//
// The count takes every company; "used by" names only a record in a company the viewer may see,
// and otherwise says "A record in another company" with no number or company name.

export type RateUse = { count: number; first: string }

/** The viewer's companies (null: every company). */
export type UseScope = readonly string[] | null

export const OTHER_COMPANY_USE = 'A record in another company'

type Row = {
  rate_id: string
  kind: Kind
  seen: boolean
  n: number
  first_number: number | null
  first_text: string | null
}

/** The order "used by" names the first use in. */
const KINDS = ['receipt', 'sale', 'refund_payment', 'revaluation', 'opening', 'draft'] as const
type Kind = (typeof KINDS)[number]

/** Rows copying the rate: same organization, currency, date, source and value. */
const copies = (alias: string) =>
  sql.raw(`${alias}.organization_id = r.organization_id and ${alias}.currency = r.currency
    and ${alias}.fx_rate_date = r.rate_date and ${alias}.fx_rate_source = r.source
    and ${alias}.fx_rate = r.rate`)

function label(row: Row): string {
  switch (row.kind) {
    case 'receipt':
      return row.first_number === null ? 'A receipt' : receiptRef(row.first_number)
    case 'sale':
      return subscriptionRef(row.first_number ?? 0)
    case 'refund_payment':
      return `Refund payment on ${subscriptionRef(row.first_number ?? 0)}`
    case 'revaluation': {
      const [on = '', company = ''] = (row.first_text ?? '').split('|')
      return `Revaluation ${fxDayText(on)} · ${company}`
    }
    case 'opening':
      return `Opening balances · ${row.first_text ?? ''}`
    case 'draft':
      return 'A journal draft'
  }
}

/** Each asked rate's uses: how many records cite it and the first, by rate id (unused: absent). */
export async function rateUses(
  db: DbOrTx,
  organizationId: string,
  rateIds: readonly string[],
  scope: UseScope = null,
): Promise<Map<string, RateUse>> {
  const out = new Map<string, RateUse>()
  if (rateIds.length === 0) return out
  const ids: SQL = sql.join(
    rateIds.map((v) => sql`${v}::uuid`),
    sql`, `,
  )
  const companies =
    scope === null
      ? null
      : sql`array[${sql.join(
          scope.map((v) => sql`${v}::uuid`),
          sql`, `,
        )}]::uuid[]`
  /** Whether the row's company is the viewer's (`alias.entity_id`). */
  const seen = (alias: string) =>
    companies === null ? sql`true` : sql`${sql.raw(alias)}.entity_id = any(${companies})`
  const result = await db.execute<Row>(sql`
    with r as materialized (
      select id, organization_id, currency, rate_date, source, rate from fx_rates
      where organization_id = ${organizationId} and id in (${ids})
    )
    select r.id as rate_id, 'receipt' as kind, ${seen('x')} as seen, count(*)::int as n,
      min(x.number) as first_number, null::text as first_text
    from r join receipts x on ${copies('x')} group by 1, 3
    union all
    select r.id, 'sale', ${seen('x')}, count(*)::int, min(x.number), null
    from r join subscriptions x on ${copies('x')} group by 1, 3
    union all
    select r.id, 'refund_payment', ${seen('x')}, count(*)::int, min(s.number), null
    from r join refund_payments x on ${copies('x')}
    join subscriptions s on s.organization_id = x.organization_id and s.id = x.subscription_id
    group by 1, 3
    union all
    select r.id, 'revaluation', ${seen('v')}, count(distinct v.id)::int, null,
      min(v.revalued_on::text || '|' || e.name)
    from r join fx_revaluation_lines l on l.organization_id = r.organization_id and l.fx_rate_id = r.id
    join fx_revaluations v on v.organization_id = l.organization_id and v.id = l.revaluation_id
    join entities e on e.organization_id = v.organization_id and e.id = v.entity_id
    group by 1, 3
    union all
    select r.id, 'opening', ${seen('x')}, count(*)::int, null, min(e.name)
    from r join opening_balance_lines x on ${copies('x')}
    join entities e on e.organization_id = x.organization_id and e.id = x.entity_id
    group by 1, 3
    union all
    select r.id, 'draft', ${seen('x')}, count(*)::int, null, null
    from r join journal_draft_lines x on ${copies('x')}
    join journal_drafts d on d.organization_id = x.organization_id and d.id = x.draft_id
      and d.status <> 'discarded'
    group by 1, 3
  `)
  // The viewer's records first, each in kind order; another company's only when there's none.
  const rank = (row: Row) => (row.seen ? 0 : KINDS.length) + KINDS.indexOf(row.kind)
  const rows = [...result.rows].sort((a, b) => rank(a) - rank(b))
  for (const row of rows) {
    const n = Number(row.n)
    if (n === 0) continue
    const known = out.get(row.rate_id)
    if (known) known.count += n
    else out.set(row.rate_id, { count: n, first: row.seen ? label(row) : OTHER_COMPANY_USE })
  }
  return out
}
