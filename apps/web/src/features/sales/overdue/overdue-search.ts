import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Sales → Overdue buyers' address (Sales slice 7 plan §6): `/sales/overdue?bucket=61-90&q=tunde`,
 * with `?sheet=log-call&sale=<id>` for Log call and `?sheet=remind` for Send reminder (the picked
 * buyers stay on the page: a link never sends reminders). The company and project are the
 * shell's `?entity` and `?project`. Hand-written, values spelt out, read in the page's own chunk;
 * the API checks them again.
 */

export const OVERDUE_BUCKET_VALUES = ['1-30', '31-60', '61-90', '90+'] as const
export type OverdueBucketChip = (typeof OVERDUE_BUCKET_VALUES)[number]

const SEGMENTS = [
  'local',
  'diaspora_uk',
  'diaspora_us',
  'diaspora_ca',
  'diaspora_uae',
  'other',
] as const

export type OverdueSearch = {
  bucket?: OverdueBucketChip
  segment?: (typeof SEGMENTS)[number]
  q?: string
  /** Oldest first is the bare address. */
  sort?: 'amount'
  page?: number
  sheet?: 'log-call' | 'remind'
  /** The sale Log call is about. */
  sale?: string
}

export function validateOverdueSearch(search: Record<string, unknown>): OverdueSearch {
  const sheet = oneOf(search.sheet, ['log-call', 'remind'] as const)
  return {
    bucket: oneOf(search.bucket, OVERDUE_BUCKET_VALUES),
    segment: oneOf(search.segment, SEGMENTS),
    q: textParam(search.q, 60),
    sort: oneOf(search.sort, ['amount'] as const),
    page: pageParam(search.page),
    sheet,
    sale: sheet === 'log-call' ? uuidParam(search.sale) : undefined,
  }
}
