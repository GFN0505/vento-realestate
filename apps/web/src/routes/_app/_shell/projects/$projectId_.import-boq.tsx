import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { BoqImportPage } from '@/features/projects/costs/import/boq-import-page'
import type { ImportSearch } from '@/features/projects/costs/import/import-search'
import { projectQuery } from '@/features/projects/projects-queries'

// Import BoQ (Projects slice 3, decision 0033): a full page beside the project, not inside it
// (`_` keeps the project page out). Needs BoQ and budget and Excel import (question 4): either
// missing is a 404. The spreadsheet reader loads only after a file is chosen.
export const Route = createFileRoute('/_app/_shell/projects/$projectId_/import-boq')({
  staticData: { projectFilter: true },
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's chunk (import-search.ts), so the parser stays out
  // of Home's first load (Sales slice 5 PR 4: room for the sales register's route).
  validateSearch: (search: Record<string, unknown>) => search as ImportSearch,
  // The check rides the page's chunk (the loader is split with it), not Home's first load.
  loader: ({ context: { queryClient }, params }) => {
    const on = effectiveAccessFrom(queryClient)?.features
    if (!isUuid(params.projectId) || !on?.has('projects.costs') || !on.has('platform.import')) {
      throw notFound()
    }
    void queryClient.prefetchQuery(projectQuery(params.projectId))
  },
  component: BoqImportPage,
})
