import {
  Decimal,
  type FxCurrency,
  type FxRateSource,
  journalRef,
  type RateRef,
  type RevaluationKind,
  type RevaluationRun,
  type RevaluationUnit,
  type RunSummary,
  rateLabel,
  saleUnitLabel,
  subscriptionRef,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { notFound } from '@/lib/errors'
import { companyInScopeForRead } from '../openings/round'

// Posted revaluation runs as the pages and the audit read them (Finance slice 7 plan §4
// `runSummary`, `revaluationRun`; decision 0078): each run with its entry, who posted it, how many
// inputs moved, the net and the rates used; and one run's stored inputs, read-only. Everything is
// read back from the run's own rows; nothing is worked out again.

type SummaryRow = {
  id: string
  kind: RevaluationKind
  on: string
  posted_at: string | Date
  by: string
  entry_id: string
  number: number
  changed: number
  net: string
}

type RateRow = {
  revaluation_id: string
  currency: FxCurrency
  fx_rate_id: string
  fx_rate: string
  fx_rate_source: FxRateSource
  fx_rate_date: string
}

const iso = (v: string | Date) => new Date(v).toISOString()

/** The rates each run used, labelled as at its date, A–Z by currency. */
async function ratesOf(tx: DbOrTx, organizationId: string, runs: readonly SummaryRow[]) {
  const out = new Map<string, (RateRef & { currency: FxCurrency })[]>()
  if (runs.length === 0) return out
  const ids = sql.join(
    runs.map((r) => sql`${r.id}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<RateRow>(sql`
    select distinct l.revaluation_id, l.currency, l.fx_rate_id, l.fx_rate::text as fx_rate,
      l.fx_rate_source::text as fx_rate_source, l.fx_rate_date::text as fx_rate_date
    from fx_revaluation_lines l
    where l.organization_id = ${organizationId} and l.revaluation_id in (${ids})
    order by l.revaluation_id, l.currency
  `)
  const on = new Map(runs.map((r) => [r.id, r.on]))
  for (const r of result.rows) {
    const refs = out.get(r.revaluation_id) ?? []
    const rate = { source: r.fx_rate_source, date: r.fx_rate_date }
    refs.push({
      currency: r.currency,
      id: r.fx_rate_id,
      rate: r.fx_rate,
      source: r.fx_rate_source,
      date: r.fx_rate_date,
      label: rateLabel(rate, on.get(r.revaluation_id)),
    })
    out.set(r.revaluation_id, refs)
  }
  return out
}

/**
 * A company's runs, newest date first (newest run first within a date). `on` narrows to some
 * dates; `latestPerDate` keeps only each date's latest run (the company page's dates).
 */
export async function runSummaries(
  tx: DbOrTx,
  q: {
    organizationId: string
    entityId: string
    on?: readonly string[]
    latestPerDate?: boolean
    limit: number
    runId?: string
  },
): Promise<RunSummary[]> {
  if (q.on?.length === 0) return []
  const dates: SQL = q.on
    ? sql`and r.revalued_on in (${sql.join(
        q.on.map((d) => sql`${d}::date`),
        sql`, `,
      )})`
    : sql``
  const one: SQL = q.runId ? sql`and r.id = ${q.runId}` : sql``
  const result = await tx.execute<SummaryRow>(sql`
    select ${q.latestPerDate ? sql`distinct on (r.revalued_on)` : sql``}
      r.id, r.kind::text as kind, r.revalued_on::text as on, r.created_at as posted_at,
      u.name as by, j.id as entry_id, j.number,
      (select count(*) from fx_revaluation_lines l where l.organization_id = r.organization_id
        and l.revaluation_id = r.id and l.difference_ngn <> 0)::int as changed,
      (select coalesce(sum(l.difference_ngn), 0) from fx_revaluation_lines l
        where l.organization_id = r.organization_id and l.revaluation_id = r.id)::text as net
    from fx_revaluations r
    join users u on u.id = r.posted_by_user_id
    join journal_entries j on j.organization_id = r.organization_id and j.source_id = r.id
      and j.source_type::text in ('fx_revaluation', 'opening_revaluation')
    where r.organization_id = ${q.organizationId} and r.entity_id = ${q.entityId} ${dates} ${one}
    order by r.revalued_on desc, r.created_at desc, r.id desc
    limit ${q.limit}
  `)
  const rates = await ratesOf(tx, q.organizationId, result.rows)
  return result.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    on: r.on,
    entryId: r.entry_id,
    number: journalRef(r.number),
    postedAt: iso(r.posted_at),
    by: r.by,
    changed: r.changed,
    net: new Decimal(r.net).toFixed(2),
    rates: rates.get(r.id) ?? [],
  }))
}

type InputRow = {
  account_id: string
  code: string
  name: string
  currency: FxCurrency
  subscription_id: string | null
  sale_number: number | null
  collection_account_id: string | null
  currency_balance: string
  carrying_ngn: string
  fx_rate_id: string
  fx_rate: string
  fx_rate_source: FxRateSource
  fx_rate_date: string
  new_ngn: string
  difference_ngn: string
}

/** A run's stored inputs as units, in position order. */
async function inputsOf(
  tx: DbOrTx,
  organizationId: string,
  run: { id: string; on: string },
): Promise<RevaluationUnit[]> {
  const result = await tx.execute<InputRow>(sql`
    select l.account_id, a.code, a.name, l.currency::text as currency, l.subscription_id,
      s.number as sale_number, l.collection_account_id, l.currency_balance::text as currency_balance,
      l.carrying_ngn::text as carrying_ngn, l.fx_rate_id, l.fx_rate::text as fx_rate,
      l.fx_rate_source::text as fx_rate_source, l.fx_rate_date::text as fx_rate_date,
      l.new_ngn::text as new_ngn, l.difference_ngn::text as difference_ngn
    from fx_revaluation_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    left join subscriptions s on s.organization_id = l.organization_id and s.id = l.subscription_id
    where l.organization_id = ${organizationId} and l.revaluation_id = ${run.id}
    order by l.position
  `)
  return result.rows.map((r) => {
    const sale = r.sale_number === null ? null : subscriptionRef(r.sale_number)
    return {
      key: r.collection_account_id
        ? `${r.account_id}:${r.currency}`
        : `${r.account_id}:${r.currency}:${r.subscription_id ?? ''}`,
      accountId: r.account_id,
      accountLabel: sale ? saleUnitLabel(sale, r.name) : `${r.code} ${r.name}`,
      currency: r.currency,
      sale,
      balance: r.currency_balance,
      carryingNgn: r.carrying_ngn,
      rate: {
        id: r.fx_rate_id,
        rate: r.fx_rate,
        source: r.fx_rate_source,
        date: r.fx_rate_date,
        label: rateLabel({ source: r.fx_rate_source, date: r.fx_rate_date }, run.on),
      },
      newNgn: r.new_ngn,
      difference: r.difference_ngn,
      settled: new Decimal(r.currency_balance).isZero() && !new Decimal(r.carrying_ngn).isZero(),
    }
  })
}

/**
 * `fx.revaluation.run`: one posted run with its stored inputs. NOT_FOUND for another
 * organization's run, or one of a company outside the viewer's scope.
 */
export function revaluationRunOf(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  input: { id: string },
): Promise<RevaluationRun> {
  return consistentRead(ctx.db, async (tx) => {
    const found = await tx.execute<{ entity_id: string }>(sql`
      select entity_id from fx_revaluations
      where organization_id = ${ctx.organizationId} and id = ${input.id}`)
    const entityId = found.rows[0]?.entity_id
    if (!entityId) throw notFound()
    const company = await companyInScopeForRead(tx, ctx, entityId)
    const [summary] = await runSummaries(tx, {
      organizationId: ctx.organizationId,
      entityId,
      runId: input.id,
      limit: 1,
    })
    if (!summary) throw notFound()
    return {
      ...summary,
      entityId,
      companyName: company.name,
      units: await inputsOf(tx, ctx.organizationId, summary),
    }
  })
}
