import { createFileRoute } from '@tanstack/react-router'
import { ProjectsPage } from '@/features/projects/projects-page'
import { firstProjectsVisit, projectsListQuery } from '@/features/projects/projects-queries'
import { validateProjectsSearch } from '@/features/projects/projects-search'

export const Route = createFileRoute('/_app/_shell/projects/')({
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateProjectsSearch,
  // The sheet isn't a dep: opening New project never refetches the list.
  loaderDeps: ({ search: { sheet: _, ...deps } }) => deps,
  loader: async ({ context: { queryClient }, deps }) => {
    // prefetchQuery never throws: a failure shows "Projects couldn't load" with Try again.
    const load = queryClient.prefetchQuery(projectsListQuery(deps))
    if (firstProjectsVisit()) await load
  },
  component: ProjectsPage,
})
