import { betweenText, CLOSE_CHECK_TITLES, Decimal } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { betweenCompanies } from '../../views/between'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'

// (10) Between companies (Finance slice 6 plan §5 table; decision 0074): the pairs touching the
// company as at the span's end, from Between companies itself, so the two pages never disagree.
// A pair that differs, or lines naming no company, are open; a pair with a company the viewer
// can't see, or with a company whose books haven't started, is `unchecked` (its amounts never
// leave between.ts).

async function betweenCheck(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const b = await betweenCompanies(
    { db: tx, organizationId: scope.organizationId, member: scope.viewer },
    { asAt: scope.span.through, entityId: scope.entityId },
  )
  const differing = b.pairs.filter((p) => p.state === 'differs')
  const total = differing.reduce(
    (t, p) => t.plus(new Decimal(p.difference ?? 0).abs()),
    new Decimal(0),
  )
  const untagged = b.untagged.filter((u) => u.entityId === scope.entityId)
  // A pair with a company whose books haven't started can't be compared: never "agrees", so the
  // item is unchecked (counted as open, a lock needs a reason) and names that company.
  const other = (p: (typeof b.pairs)[number]) => (p.a.id === scope.entityId ? p.b.name : p.a.name)
  const notStarted = b.pairs.filter((p) => p.state === 'cant_compare').map(other)
  const open = differing.length > 0 || untagged.length > 0
  const state = open ? 'open' : b.hiddenPairs > 0 || notStarted.length > 0 ? 'unchecked' : 'done'
  const rows = [
    ...differing.map((p) => ({
      // Pairs are keyed in name order, so the other company may be either side.
      label: other(p),
      amount: new Decimal(p.difference ?? 0).toFixed(2),
      subscriptionId: null,
    })),
    ...untagged.map((u) => ({ label: u.accountName, amount: u.amount, subscriptionId: null })),
  ]
  return {
    state,
    title: CLOSE_CHECK_TITLES.between_companies,
    detail: betweenText(scope.span.through, {
      pairs: b.pairs.length,
      differing: differing.length,
      total: total.toFixed(2),
      untagged: untagged.length,
      hidden: b.hiddenPairs,
      notStarted,
    }),
    count: differing.length + untagged.length,
    amount: total.toFixed(2),
    rows: rows.slice(0, 5),
    more: Math.max(0, rows.length - 5),
    link: { kind: 'between_companies', entityId: scope.entityId, asAt: scope.span.through },
  }
}

export const BETWEEN_CHECK: CloseCheckDef = {
  key: 'between_companies',
  feature: 'finance.intercompany',
  run: betweenCheck,
}
