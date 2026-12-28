import {
  Decimal,
  type FxRateSource,
  type PostingRole,
  revaluationDescription,
  revaluationOffsetMemo,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  assertBalanced,
  type DraftLine,
  LedgerBuildError,
  ngnLine,
  present,
  revaluationLine,
} from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// A revaluation run (Finance slice 7 plan §5 "The source", decision 0078), built from the run's
// stored inputs alone: one line per input whose difference isn't 0, on that input's account, in
// its currency with currency amount 0 and the rate copied (debit when the difference is
// positive); then one naira line per currency, the opposite of that currency's net, to FX
// unrealised (7110), or to opening balance equity (3200) for a start run. Debits equal credits
// exactly, with no rounding line. 0105's deferred check holds the entry to the same rule at
// commit.

export type RevaluationInputRow = {
  accountId: string
  currency: string
  subscriptionId: string | null
  contactId: string | null
  projectId: string | null
  collectionAccountId: string | null
  fxRate: string
  fxRateSource: FxRateSource
  fxRateDate: string
  differenceNgn: string
}

export type RevaluationRunFacts = {
  kind: 'month_end' | 'start'
  revaluedOn: string
  inputs: RevaluationInputRow[]
}

/** The account the other side of each currency goes to. */
export const offsetRole = (kind: 'month_end' | 'start'): PostingRole =>
  kind === 'start' ? 'opening_balance_equity' : 'fx_unrealised'

/** Pure: the run's lines from its inputs, in their order, then the offsets A–Z by currency. */
export function revaluationLines(run: RevaluationRunFacts): DraftLine[] {
  const nets = new Map<string, { net: Decimal; rate: string; date: string }>()
  const units = run.inputs.map((i) => {
    const d = new Decimal(i.differenceNgn)
    if (d.isZero()) return null
    const prev = nets.get(i.currency)
    nets.set(i.currency, {
      net: (prev?.net ?? new Decimal(0)).plus(d),
      rate: prev?.rate ?? i.fxRate,
      date: prev?.date ?? i.fxRateDate,
    })
    return revaluationLine(
      { accountId: i.accountId },
      d.gt(0) ? 'debit' : 'credit',
      i.currency,
      toMoneyString(d.abs()),
      { rate: i.fxRate, source: i.fxRateSource, date: i.fxRateDate },
      {
        subscriptionId: i.subscriptionId,
        contactId: i.contactId,
        projectId: i.projectId,
        collectionAccountId: i.collectionAccountId,
      },
    )
  })
  const role = offsetRole(run.kind)
  const offsets = [...nets]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, n]) =>
      ngnLine(
        { role },
        n.net.gt(0) ? 'credit' : 'debit',
        toMoneyString(n.net.abs()),
        {},
        revaluationOffsetMemo(currency, n.rate, n.date),
      ),
    )
  const lines = present([...units, ...offsets])
  if (lines.length === 0) throw new LedgerBuildError('A revaluation with nothing to move')
  assertBalanced(lines)
  return lines
}

type Row = {
  kind: 'month_end' | 'start'
  revalued_on: string
  account_id: string | null
  currency: string | null
  subscription_id: string | null
  contact_id: string | null
  project_id: string | null
  collection_account_id: string | null
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  difference_ngn: string | null
}

/** The run and its inputs in position order (inputs absent: a run with none). */
export async function runFacts(
  tx: DbOrTx,
  organizationId: string,
  runId: string,
): Promise<RevaluationRunFacts> {
  const result = await tx.execute<Row>(sql`
    select r.kind::text as kind, r.revalued_on::text as revalued_on, l.account_id, l.currency,
      l.subscription_id, l.contact_id, l.project_id, l.collection_account_id,
      l.fx_rate::text as fx_rate, l.fx_rate_source::text as fx_rate_source,
      l.fx_rate_date::text as fx_rate_date, l.difference_ngn::text as difference_ngn
    from fx_revaluations r
    left join fx_revaluation_lines l on l.organization_id = r.organization_id
      and l.revaluation_id = r.id
    where r.organization_id = ${organizationId} and r.id = ${runId}
    order by l.position
  `)
  const first = result.rows[0]
  if (!first) throw new Error('ledger: no such revaluation run')
  const inputs: RevaluationInputRow[] = []
  for (const r of result.rows) {
    if (!r.account_id || !r.currency || !r.fx_rate || !r.fx_rate_source || !r.fx_rate_date) {
      continue
    }
    inputs.push({
      accountId: r.account_id,
      currency: r.currency,
      subscriptionId: r.subscription_id,
      contactId: r.contact_id,
      projectId: r.project_id,
      collectionAccountId: r.collection_account_id,
      fxRate: r.fx_rate,
      fxRateSource: r.fx_rate_source,
      fxRateDate: r.fx_rate_date,
      differenceNgn: r.difference_ngn ?? '0',
    })
  }
  return { kind: first.kind, revaluedOn: first.revalued_on, inputs }
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  if (key.event !== 'posted') throw new Error(`ledger: a revaluation doesn't post ${key.event}`)
  const run = await runFacts(tx, organizationId, key.id)
  const expected = run.kind === 'start' ? 'opening_revaluation' : 'fx_revaluation'
  if (key.source !== expected) {
    throw new Error(`ledger: a ${run.kind} revaluation posts as ${expected}, not ${key.source}`)
  }
  return {
    kind: 'entry',
    event: 'posted',
    entryDate: run.revaluedOn,
    description: revaluationDescription(run.kind, run.revaluedOn),
    ...fresh,
    lines: revaluationLines(run),
  }
}

/** Both revaluation sources read the same table and builder. */
export const fxRevaluationSource: LedgerSourceDef = { table: 'fx_revaluations', build }
