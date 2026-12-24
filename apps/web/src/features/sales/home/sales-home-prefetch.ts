import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { salesHomeQuery } from '../units/units-queries'

/** Home's loader starts `sales.home` through this small chunk, beside the page's own code. */
export function prefetchSalesHome(
  queryClient: QueryClient,
  deps: { entity?: string; project?: string },
): void {
  void queryClient.prefetchQuery(salesHomeQuery(uuidParam(deps.entity), uuidParam(deps.project)))
}
