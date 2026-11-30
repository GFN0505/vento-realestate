import { createFileRoute } from '@tanstack/react-router'
import { ParcelsPage } from '@/features/land/parcels-page'
import {
  firstParcelsVisit,
  mapSetupQuery,
  parcelsListQuery,
  parcelsMapQuery,
} from '@/features/land/parcels-queries'
import { validateParcelsSearch } from '@/features/land/parcels-search'

export const Route = createFileRoute('/_app/_shell/land/')({
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateParcelsSearch,
  // The sheet and the map's selection aren't deps: opening either never refetches the list.
  loaderDeps: ({ search: { q, filter, sort, dir, page, entity, view } }) => ({
    q,
    filter,
    sort,
    dir,
    page,
    entity,
    view,
  }),
  loader: async ({ context: { queryClient }, deps }) => {
    // The Map view's parcels and tiles load beside the list (its header line), not after it.
    if (deps.view === 'map') {
      void queryClient.prefetchQuery(parcelsMapQuery(deps))
      void queryClient.prefetchQuery(mapSetupQuery())
    }
    // prefetchQuery never throws: a failure shows "Parcels couldn't load" with Try again.
    const load = queryClient.prefetchQuery(parcelsListQuery(deps))
    // The first visit arrives with its rows; after that, chips and search don't wait.
    if (firstParcelsVisit()) await load
  },
  component: ParcelsPage,
})
