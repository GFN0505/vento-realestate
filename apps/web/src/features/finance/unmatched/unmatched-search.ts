import { UNMATCHED_REASONS, UNMATCHED_STATUSES, type UnmatchedReason } from '@vento/shared'
import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Unmatched money in's address (Finance slice 12 plan §7; slice 13 §7):
 * `/finance/unmatched?reason=sale_closed&status=resolved&page=2`, with `&item=<id>` for one
 * payment's details and `&sale=<id>` for the sale picked to match it to (so a reload or a shared
 * link keeps the match panel where it was). *Open*, the default, stays out of the address. The
 * company is the shell's `?entity`. Hand-written and read in the page's own chunk: the route takes
 * the address as typed. The API checks them again.
 */

/**
 * The chips over the list besides the queue (*Open*, the default): matched, closed, and cleared
 * by a journal (slice 14, Not buyer money). Bank statement lines have *Open* and *Matched* only.
 */
const VIEWS = UNMATCHED_STATUSES.filter(
  (s): s is Exclude<(typeof UNMATCHED_STATUSES)[number], 'open'> => s !== 'open',
)
export type UnmatchedView = (typeof VIEWS)[number]

/** Where the money came from (slice 14): Paystack, the default, or a bank statement line. */
export type UnmatchedSource = 'paystack' | 'statement'

export type UnmatchedSearch = {
  /** *Bank statements*; Paystack is the bare address. */
  source?: 'statement'
  reason?: UnmatchedReason
  status?: UnmatchedView
  page?: number
  /** The payment whose details are open. */
  item?: string
  /** A bank statement line whose sheet is open (slice 14). */
  line?: string
  /** The sale picked in the open payment's or line's match panel. */
  sale?: string
  /** Not buyer money over the open payment or line (slice 14). */
  sheet?: 'not-buyer-money'
  /** Its clearing journal: new, or the draft once saved. */
  journal?: string
}

/**
 * The list the page shows (slice 14): bank statement lines when asked for and on, or when
 * they're the only kind on; Paystack's otherwise, so a link never empties the page.
 */
export function unmatchedSourceOf(
  search: Record<string, unknown>,
  on: { paystack: boolean; lines: boolean },
): UnmatchedSource {
  return on.lines && (search.source === 'statement' || !on.paystack) ? 'statement' : 'paystack'
}

/** The address as the shown list reads it (`source`, by default the address's own ask). */
export function validateUnmatchedSearch(
  search: Record<string, unknown>,
  source: UnmatchedSource = search.source === 'statement' ? 'statement' : 'paystack',
): UnmatchedSearch {
  const statement = source === 'statement'
  const item = statement ? undefined : uuidParam(search.item)
  const line = statement ? uuidParam(search.line) : undefined
  const open = item ?? line
  return {
    source: statement ? 'statement' : undefined,
    reason: statement ? undefined : oneOf(search.reason, UNMATCHED_REASONS),
    status: statement
      ? search.status === 'resolved'
        ? 'resolved'
        : undefined
      : oneOf(search.status, VIEWS),
    page: pageParam(search.page),
    item,
    line,
    sale: open ? uuidParam(search.sale) : undefined,
    sheet: open && search.sheet === 'not-buyer-money' ? 'not-buyer-money' : undefined,
    journal: open ? (search.journal === 'new' ? 'new' : uuidParam(search.journal)) : undefined,
  }
}
