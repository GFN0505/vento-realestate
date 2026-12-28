import {
  lagosTodayIso,
  MAX_REVALUATION_UNITS,
  NEVER_REVALUED,
  type RevaluationInput,
  type RevaluationPreview,
  type RevaluationUnit,
  revaluationDateLabel,
  subscriptionRef,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { badRequest } from '@/lib/errors'
import { roleAccounts } from '../close/checklist/sums'
import { companyInScopeForRead } from '../openings/round'
import { offsetRole } from '../sources/fx-revaluation'
import { booksStatus } from '../views/status'
import { type WorkedOut, type WorkedUnit, workOut } from './figures'
import { toRateRef } from './offered'
import { runSummaries } from './runs-read'
import { booksBlock, figuresBlock, kindOf, type RevaluationBooks, refusal } from './state'

// `fx.revaluation.preview` (Finance slice 7 plan §5 "Preview"): the run as it would post now,
// worked out in one read with no lock (so it never holds a posting back), with the reason it
// can't post (if any) inside the answer rather than as an error, so the page can say why. The post
// works the same figures out again under the books row's lock and refuses if the digest moved.

export type PreviewCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** A worked-out unit as the page shows it. */
export const unitOut = (u: WorkedUnit, on: string): RevaluationUnit => ({
  key: u.key,
  accountId: u.accountId,
  accountLabel: u.label,
  currency: u.currency,
  sale: u.saleNumber === null ? null : subscriptionRef(u.saleNumber),
  balance: u.balance,
  carryingNgn: u.carrying,
  rate: u.rate ? toRateRef(u.rate, on) : null,
  newNgn: u.newNgn,
  difference: u.difference,
  settled: u.settled,
})

/** A run examines at most 5,000 units (a database check too): more is refused in words. */
export function assertFewEnough(w: WorkedOut): void {
  if (w.units.length > MAX_REVALUATION_UNITS) {
    throw badRequest(
      'too_many_rows',
      `This company has ${w.units.length.toLocaleString('en-NG')} foreign balances. Vento Real Estate revalues up to ${MAX_REVALUATION_UNITS.toLocaleString('en-NG')} at a time. Ask Vento Real Estate support.`,
    )
  }
}

/** The accounts never revalued, by their names in the chart, then the kinds of asset. */
async function neverRevalued(tx: DbOrTx, organizationId: string): Promise<string[]> {
  const roles = await roleAccounts(tx, organizationId, ['contract_liability', 'buyer_charges_held'])
  const held = roles.get('contract_liability')?.name ?? NEVER_REVALUED[0]
  const charges = roles.get('buyer_charges_held')?.name ?? NEVER_REVALUED[1]
  return [held, charges, ...NEVER_REVALUED.slice(2)]
}

/**
 * At most 10 choices (the schema's cap), the rate in use always among them: it first, then the
 * nine best others. A run's rate can be older than ten newer rates added since.
 */
function optionsWithChosen<T extends { id: string }>(chosen: T | null, options: readonly T[]): T[] {
  if (!chosen) return options.slice(0, 10)
  return [chosen, ...options.filter((o) => o.id !== chosen.id).slice(0, 9)]
}

export function previewRevaluation(
  ctx: PreviewCtx,
  input: RevaluationInput,
  today: string = lagosTodayIso(),
): Promise<RevaluationPreview> {
  return consistentRead(ctx.db, async (tx) => {
    const org = ctx.organizationId
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const status = await booksStatus(tx, org, company)
    const kind = kindOf(input.on, status.ledgerStartOn)
    const books: RevaluationBooks = {
      companyName: company.name,
      ledgerStartOn: status.ledgerStartOn,
      state: status.state,
      lockedThrough: status.lockedThrough,
    }
    const worked = await workOut(
      tx,
      { organizationId: org, entityId: company.id, on: input.on },
      input.rates ?? [],
    )
    assertFewEnough(worked)
    const blocked = booksBlock(books, kind, input.on, today) ?? figuresBlock(worked)
    const offset = (await roleAccounts(tx, org, [offsetRole(kind)])).get(offsetRole(kind))
    return {
      entityId: company.id,
      companyName: company.name,
      on: input.on,
      kind,
      label: revaluationDateLabel(kind, input.on),
      rates: worked.rates.map((r) => ({
        currency: r.currency,
        chosen: r.chosen ? toRateRef(r.chosen, input.on) : null,
        options: optionsWithChosen(r.chosen, r.options).map((o) => toRateRef(o, input.on)),
        missing: r.missing,
        usedByLastRun: r.usedByLastRun,
      })),
      units: worked.units.map((u) => unitOut(u, input.on)),
      changed: worked.changed,
      totals: worked.totals,
      net: worked.net,
      offsetAccount: offset ? `${offset.code} ${offset.name}` : '',
      blocked,
      message: blocked ? refusal(blocked, books, input.on, worked).message : null,
      digest: worked.digest,
      runs: await runSummaries(tx, {
        organizationId: org,
        entityId: company.id,
        on: [input.on],
        limit: 20,
      }),
      neverRevalued: await neverRevalued(tx, org),
    }
  })
}
