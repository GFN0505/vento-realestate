import {
  addDays,
  hasPermission,
  lagosTodayIso,
  MAX_REVALUATION_DATES,
  monthEndOf,
  type RevaluationCompany,
  type RevaluationKind,
  revaluationDateLabel,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { companyInScopeForRead } from '../openings/round'
import { booksStatus } from '../views/status'
import { runSummaries } from './runs-read'
import { readUnits } from './units'

// `fx.revaluation.company` (Finance slice 7 plan §2 rule 4, §5 "Company"): the dates a company
// can revalue today in Lagos, each with its latest run, and its last runs. Display only: the post
// checks everything again under the books row's lock.

/**
 * Rule 4's month-ends: after the start and the lock, on or before `today` (the month-end day
 * itself counts, owner Q8), latest first, at most 24.
 */
export function revaluableMonthEnds(
  today: string,
  ledgerStartOn: string,
  lockedThrough: string | null,
): string[] {
  const after = lockedThrough && lockedThrough > ledgerStartOn ? lockedThrough : ledgerStartOn
  const out: string[] = []
  let m = monthEndOf(addDays(after, 1))
  while (m <= today) {
    out.push(m)
    m = monthEndOf(addDays(m, 1))
  }
  return out.slice(-MAX_REVALUATION_DATES).reverse()
}

/** True when the openings hold a foreign amount on a revalues account (the start can move). */
async function openingsHoldForeign(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  startOn: string,
): Promise<boolean> {
  return (await readUnits(tx, organizationId, entityId, startOn)).length > 0
}

export function revaluationCompanyOf(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  input: { entityId: string },
  today: string = lagosTodayIso(),
): Promise<RevaluationCompany> {
  return consistentRead(ctx.db, async (tx) => {
    const org = ctx.organizationId
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const status = await booksStatus(tx, org, company)
    const start = status.ledgerStartOn
    const days: { on: string; kind: RevaluationKind }[] = []
    if (status.state === 'ready' && start) {
      for (const on of revaluableMonthEnds(today, start, status.lockedThrough)) {
        days.push({ on, kind: 'month_end' })
      }
      if (
        status.lockedThrough === null &&
        (await openingsHoldForeign(tx, org, company.id, start))
      ) {
        days.push({ on: start, kind: 'start' })
      }
    }
    const scope = { organizationId: org, entityId: company.id }
    const latest = await runSummaries(tx, {
      ...scope,
      on: days.map((d) => d.on),
      latestPerDate: true,
      limit: MAX_REVALUATION_DATES + 1,
    })
    const byDay = new Map(latest.map((r) => [r.on, r]))
    const create = hasPermission(ctx.member.permissions, 'accounting', 'create')
    return {
      entityId: company.id,
      companyName: company.name,
      state: status.state,
      startOn: start,
      lockedThrough: status.lockedThrough,
      dates: days.map((d) => ({
        on: d.on,
        kind: d.kind,
        label: revaluationDateLabel(d.kind, d.on),
        lastRun: byDay.get(d.on) ?? null,
      })),
      history: await runSummaries(tx, { ...scope, limit: MAX_REVALUATION_DATES }),
      canRun: create && !company.archived && days.length > 0,
    }
  })
}
