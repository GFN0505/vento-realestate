import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { financeHomeQuery } from './finance-home-queries'

/** Home's loader starts `finance.home` through this small chunk, beside the page's own code. */
export function prefetchFinanceHome(
  queryClient: QueryClient,
  deps: { entity?: string; project?: string },
): void {
  void queryClient.prefetchQuery(financeHomeQuery(uuidParam(deps.entity), uuidParam(deps.project)))
}
