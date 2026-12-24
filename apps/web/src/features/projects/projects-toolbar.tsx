import { FilterChips } from '@vento/ui/components/filter-chips'
import { SearchField } from '@vento/ui/components/search-field'
import { PROJECT_FILTER_CHIPS, PROJECTS_COPY } from './project-words'
import type { ProjectsSearch } from './projects-search'

type Props = {
  search: ProjectsSearch
  update: (patch: Partial<ProjectsSearch>, options?: { replace?: boolean }) => void
}

/**
 * Search (name, company or place) and the All · In construction · Behind · Planning · Completed
 * · Archived chips, both in the address. Phones: the chips scroll sideways in one row.
 */
export function ProjectsToolbar({ search, update }: Props) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
      <SearchField
        id="projects-search"
        value={search.q}
        onSearch={(q) => update({ q, page: undefined }, { replace: true })}
        label={PROJECTS_COPY.search}
        placeholder={PROJECTS_COPY.search}
        className="md:w-72"
      />
      <FilterChips
        label="Show"
        chips={PROJECT_FILTER_CHIPS}
        value={search.filter ?? 'all'}
        onChange={(filter) =>
          update({ filter: filter === 'all' ? undefined : filter, page: undefined })
        }
        className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 md:mx-0 md:px-0 [&>button]:shrink-0"
      />
    </div>
  )
}
