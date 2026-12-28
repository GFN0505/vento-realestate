import { CLOSE_CHECK_TITLES, Decimal, revaluationCheckText } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { workOut } from '../../fx/figures'
import { nameOf } from '../../fx/state'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'

// The close checklist's revaluation item (spec item 7; Finance slice 7 plan §5 "Close checklist",
// decision 0078): the company's units as at the span's last day (a span checks its last day only),
// each currency at the rate the latest run on that day used, else the offered rate, worked out by
// the run's own function. Done when nothing would move; open when something would, or when a
// currency with a balance has no rate or a balance is too large to work out at it. It links to the run page for the company and day.

const MAX_ROWS = 5

async function revaluation(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const on = scope.span.through
  const w = await workOut(tx, {
    organizationId: scope.organizationId,
    entityId: scope.entityId,
    on,
  })
  const moved = w.units
    .filter((u) => u.difference !== null && !new Decimal(u.difference).isZero())
    .sort(
      (a, b) =>
        new Decimal(b.difference ?? 0).abs().comparedTo(new Decimal(a.difference ?? 0).abs()) ||
        (a.key < b.key ? -1 : 1),
    )
  const missing = w.missing.length > 0
  const open = missing || moved.length > 0 || w.tooLarge !== null
  return {
    state: open ? 'open' : 'done',
    title: CLOSE_CHECK_TITLES.revaluation,
    detail: revaluationCheckText({
      through: on,
      units: w.units.length,
      changed: moved.length,
      net: w.net,
      missing: w.missing,
      tooLarge: w.tooLarge ? { account: nameOf(w.tooLarge), currency: w.tooLarge.currency } : null,
    }),
    count: missing ? w.missing.length : moved.length,
    // The net, as the run page totals it (its sign is in the words). A figure too large to work
    // out leaves it unknown, so no amount is shown.
    amount: missing || w.tooLarge ? null : new Decimal(w.net).abs().toFixed(2),
    rows: moved.slice(0, MAX_ROWS).map((u) => ({
      label: u.label,
      amount: new Decimal(u.difference ?? 0).toFixed(2),
      subscriptionId: u.subscriptionId,
    })),
    more: Math.max(0, moved.length - MAX_ROWS),
    link: { kind: 'revaluation', entityId: scope.entityId, on },
  }
}

export const REVALUATION_CHECK: CloseCheckDef = {
  key: 'revaluation',
  feature: null,
  run: revaluation,
}
