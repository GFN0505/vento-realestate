import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { landHomeQuery } from '@/features/land/parcels-queries'

/**
 * Home's loader starts Land & legal's read (`land.home`, also behind any live land tile)
 * through this small chunk, beside the page's own code. Owners' and admins' blocked parcels are
 * *Needs attention*'s (shell/attention).
 */
export function prefetchLandHome(queryClient: QueryClient, entity: string | undefined): void {
  void queryClient.prefetchQuery(landHomeQuery(uuidParam(entity)))
}
