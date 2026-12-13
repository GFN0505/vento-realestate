import { oneOf, pageParam, textParam, uuidParam } from '@/lib/search-params'

/*
 * Finance → Receipts' address (payments plan §8): `/finance/receipts?status=held&q=ada` and a
 * receipt at `/finance/receipts/<id>`, with `?sheet=record-receipt&sub=…` for Record receipt (⌘K),
 * and on a receipt `?sheet=reverse` or `?sheet=clear`. The company is the shell's `?entity`.
 * Hand-written and read in the pages' own chunk: the route takes the address as typed.
 */

export type ReceiptsSearch = {
  status?: 'held' | 'reversed'
  q?: string
  page?: number
  sheet?: 'record-receipt' | 'reverse' | 'clear'
  /** The subscription Record receipt starts with. */
  sub?: string
}

export function validateReceiptsSearch(search: Record<string, unknown>): ReceiptsSearch {
  const sheet = oneOf(search.sheet, ['record-receipt', 'reverse', 'clear'] as const)
  return {
    status: oneOf(search.status, ['held', 'reversed'] as const),
    q: textParam(search.q, 80),
    page: pageParam(search.page),
    sheet,
    sub: sheet === 'record-receipt' ? uuidParam(search.sub) : undefined,
  }
}
