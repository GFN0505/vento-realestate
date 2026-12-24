import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { ProjectPage } from '@/features/projects/detail/project-page'
import { validateProjectSearch } from '@/features/projects/detail/project-search'
import { projectQuery } from '@/features/projects/projects-queries'

export const Route = createFileRoute('/_app/_shell/projects/$projectId')({
  staticData: { projectFilter: true },
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateProjectSearch,
  // Tabs and sheets aren't deps: switching them never refetches the project.
  loader: ({ context: { queryClient }, params }) => {
    if (!isUuid(params.projectId)) throw notFound()
    // Not awaited: the page shows its skeleton at once; a failure shows Try again in place.
    void queryClient.prefetchQuery(projectQuery(params.projectId))
  },
  component: ProjectPage,
})
