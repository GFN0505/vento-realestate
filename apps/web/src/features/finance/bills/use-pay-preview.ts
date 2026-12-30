import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { BillPayPreviewInput } from '@vento/shared'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

/** Typing pauses this long before the server works the WHT out again (it allows 120 a minute). */
const DEBOUNCE_MS = 300

export function payStartQuery(billId: string) {
  return orpc.finance.bills.payStart.queryOptions({
    input: { billId },
    // Balances and the bill's version move with every payment: read fresh on each open.
    staleTime: 0,
    retry: 1,
  })
}

/**
 * The WHT `pay` would keep back for the amount and day as typed, from the same engine (plan §5).
 * The last answer stays on screen while the next loads; `current` says whether the answer on
 * screen is for what is typed now, so Pay only ever names a figure the server worked out.
 */
export function usePayPreview(input: BillPayPreviewInput | null) {
  const typed = input ? JSON.stringify(input) : null
  const settled = useDebouncedValue(typed, DEBOUNCE_MS)
  const asked: BillPayPreviewInput | null = settled ? JSON.parse(settled) : null
  const query = useQuery({
    ...orpc.finance.bills.payPreview.queryOptions({
      input: asked ?? { billId: '', version: 1, settle: '0', paidOn: '' },
      staleTime: 30_000,
      retry: 1,
      placeholderData: keepPreviousData,
    }),
    enabled: asked !== null,
  })
  const current =
    typed !== null && typed === settled && query.data !== undefined && !query.isPlaceholderData
  return {
    /** Null while nothing readable is typed: the block asks for an amount instead. */
    data: typed === null ? undefined : query.data,
    current,
    loading: typed !== null && !current && !query.isError,
    failed: typed !== null && query.isError && !query.isFetching,
    retry: () => void query.refetch(),
  }
}
