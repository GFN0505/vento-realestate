import { oneOf, pageParam, textParam } from '@vento/ui/lib/search-params'

/*
 * Sales → Buyers' address (Sales slice 2 plan §8): `/sales/buyers?kyc=pending&segment=diaspora_uk`
 * and `?sheet=add`. Hand-written, not zod, and the values spelt out rather than read from the
 * shared catalogs: route search validation runs in the entry bundle (bundle-check allows this one
 * file). The API checks them again.
 */

export type BuyersSearch = {
  q?: string
  /** The KYC chip: a stored status, or an expired ID (needs Compliance view). */
  kyc?: 'not_collected' | 'pending' | 'verified' | 'flagged' | 'expired'
  segment?: 'local' | 'diaspora_uk' | 'diaspora_us' | 'diaspora_ca' | 'diaspora_uae' | 'other'
  /** Show archived: only archived buyers. */
  archived?: true
  sort?: 'name' | 'since' | 'updated'
  dir?: 'asc' | 'desc'
  page?: number
  /** **Add buyer**. */
  sheet?: 'add'
}

export function validateBuyersSearch(search: Record<string, unknown>): BuyersSearch {
  return {
    q: textParam(search.q, 60),
    kyc: oneOf(search.kyc, ['not_collected', 'pending', 'verified', 'flagged', 'expired'] as const),
    segment: oneOf(search.segment, [
      'local',
      'diaspora_uk',
      'diaspora_us',
      'diaspora_ca',
      'diaspora_uae',
      'other',
    ] as const),
    archived: search.archived === true || search.archived === 'true' || undefined,
    sort: oneOf(search.sort, ['name', 'since', 'updated'] as const),
    dir: oneOf(search.dir, ['asc', 'desc'] as const),
    page: pageParam(search.page),
    sheet: oneOf(search.sheet, ['add'] as const),
  }
}
