import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { preloadBoundarySheet, preloadBoundaryTab } from '@/features/land/detail/boundary-lazy'
import { ParcelPage } from '@/features/land/detail/parcel-page'
import { validateParcelSearch } from '@/features/land/detail/parcel-search'
import { boundaryQuery, mapSetupQuery, parcelQuery } from '@/features/land/parcels-queries'

export const Route = createFileRoute('/_app/_shell/land/$parcelId')({
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateParcelSearch,
  // Tabs and sheets aren't deps: switching them never refetches the parcel.
  loader: ({ context: { queryClient }, params, location }) => {
    if (!isUuid(params.parcelId)) throw notFound()
    // Not awaited: the page shows its skeleton at once; a failure shows Try again in place.
    void queryClient.prefetchQuery(parcelQuery(params.parcelId))
    // A link straight to the Boundary tab or sheet loads it beside the parcel, not after it.
    const { tab, sheet } = location.search as { tab?: string; sheet?: string }
    if (tab === 'boundary' || sheet === 'boundary') {
      void queryClient.prefetchQuery(boundaryQuery(params.parcelId))
      void queryClient.prefetchQuery(mapSetupQuery())
      // Their code too, with the map's, all at once rather than one after the other.
      if (tab === 'boundary') preloadBoundaryTab()
      if (sheet === 'boundary') preloadBoundarySheet()
    }
  },
  component: ParcelPage,
})
