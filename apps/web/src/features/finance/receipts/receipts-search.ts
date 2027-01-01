import { dateParam, oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Receipts' address (payments plan §8): `/finance/receipts?status=held&q=ada` and a
 * receipt at `/finance/receipts/<id>`, `?from=2026-12-01&to=2026-12-23` for the days received
 * (the overview's Collected tile opens this month), with `?sheet=record-receipt&sub=…` for Record receipt (⌘K),
 * and on a receipt `?sheet=reverse` or `?sheet=clear`. The company is the shell's `?entity`.
 * Hand-written and read in the pages' own chunk: the route takes the address as typed.
 */

export type ReceiptsSearch = {
  status?: 'held' | 'reversed'
  q?: string
  /** Received on or after (a Lagos day). */
  from?: string
  /** Received on or before (a Lagos day). */
  to?: string
  page?: number
  /** `paid-twice`: the open Paid twice? checks (B4, Finance home's **Check payments**). */
  sheet?: 'record-receipt' | 'reverse' | 'clear' | 'paid-twice'
  /** The subscription Record receipt starts with. */
  sub?: string
}

export function validateReceiptsSearch(search: Record<string, unknown>): ReceiptsSearch {
  const sheet = oneOf(search.sheet, ['record-receipt', 'reverse', 'clear', 'paid-twice'] as const)
  return {
    status: oneOf(search.status, ['held', 'reversed'] as const),
    q: textParam(search.q, 80),
    ...dayRange(dateParam(search.from), dateParam(search.to)),
    page: pageParam(search.page),
    sheet,
    sub: sheet === 'record-receipt' ? uuidParam(search.sub) : undefined,
  }
}

/** Both days, in order, or neither: a hand-edited range the wrong way round is ignored. */
function dayRange(
  from: string | undefined,
  to: string | undefined,
): { from?: string; to?: string } {
  if (from && to && from > to) return {}
  return { from, to }
}
