import type { CostsFrom } from '@vento/shared'
import type { DbOrTx } from '@/db/client'

// The costs seam (decision 0034): committed and actual per phase are read here and nowhere else.
// Slice 3 has no purchase orders or goods received, so every phase reads ₦0 and `costsFrom` is
// `none`. Slice 4 sums approved PO lines not yet received (committed) and goods received at PO
// rate (actual) here, in SQL and never stored; Finance later adds costs billed without a PO.

export type PhaseCost = { committed: string; actual: string }

export const NO_COST: PhaseCost = { committed: '0.00', actual: '0.00' }

/** Where the numbers come from today: the screens word their empty line from it. */
export const COSTS_SOURCE: CostsFrom = 'none'

/** Committed and actual by phase id for these projects; a phase missing from the map is ₦0. */
export async function phaseCosts(
  _db: DbOrTx,
  _organizationId: string,
  _projectIds: readonly string[],
): Promise<Map<string, PhaseCost>> {
  return new Map()
}
