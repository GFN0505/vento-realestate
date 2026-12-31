import type { CloseCheck, FeatureKey } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { type CheckScope, CLOSE_CHECKS, type CloseCheckDef } from './registry'

// Runs the registered checks (decision 0076) for one company and span, in sequence, in the
// caller's read transaction, and counts them. `unchecked` (a check that can't be answered, e.g. a
// pair with a company the viewer can't see) counts as open for the lock's reason rule, though the
// page words it differently. Nothing is stored: a lock keeps only what it saw (lock.ts).

export type ChecklistRun = {
  items: CloseCheck[]
  done: number
  open: number
  total: number
}

/** The checks the organization has: those whose feature it has, or that need none. */
export function availableChecks(
  features: { has(key: FeatureKey): boolean },
  checks: readonly CloseCheckDef[] = CLOSE_CHECKS,
): CloseCheckDef[] {
  return checks.filter((c) => c.feature === null || features.has(c.feature))
}

export async function runChecklist(
  tx: DbOrTx,
  scope: CheckScope,
  checks: readonly CloseCheckDef[],
): Promise<ChecklistRun> {
  const items: CloseCheck[] = []
  // In sequence: one transaction's connection runs one query at a time anyway.
  for (const check of checks) {
    if (check.applies && !(await check.applies(tx, scope))) continue
    items.push({ key: check.key, ...(await check.run(tx, scope)) })
  }
  const done = items.filter((i) => i.state === 'done').length
  return { items, done, open: items.length - done, total: items.length }
}

/** What a lock keeps of the list (decision 0076): keys, states, counts and amounts only. */
export function seenOf(run: ChecklistRun) {
  return run.items.map((i) => ({ key: i.key, state: i.state, count: i.count, amount: i.amount }))
}
