import { createFileRoute } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { parcelQuery } from '@/features/land/parcels-queries'
import { ProjectsPage } from '@/features/projects/projects-page'
import { firstProjectsVisit, projectsListQuery } from '@/features/projects/projects-queries'
import { validateProjectsSearch } from '@/features/projects/projects-search'

export const Route = createFileRoute('/_app/_shell/projects/')({
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateProjectsSearch,
  // The sheet isn't a dep: opening New project never refetches the list.
  loaderDeps: ({ search: { sheet: _, parcel: __, ...deps } }) => deps,
  loader: async ({ context: { queryClient }, deps, location }) => {
    // A parcel's Start a project from a shared link: the parcel loads beside the list.
    // Read as validateProjectsSearch does: a hand-edited `?parcel=junk` fetches nothing.
    const raw = location.search as { sheet?: unknown; parcel?: unknown }
    const parcel = raw.sheet === 'new' ? uuidParam(raw.parcel) : undefined
    if (parcel) void queryClient.prefetchQuery(parcelQuery(parcel))
    // prefetchQuery never throws: a failure shows "Projects couldn't load" with Try again.
    const load = queryClient.prefetchQuery(projectsListQuery(deps))
    if (firstProjectsVisit()) await load
  },
  component: ProjectsPage,
})
