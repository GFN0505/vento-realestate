import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useMe } from '@vento/ui/account/use-me'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon } from 'lucide-react'
import { useId } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { homeHasProjectParts } from '@/features/shell/home-kpis'
import { projectQuery } from '../projects-queries'
import { useCurrentProject, useProjectSync } from './use-current-project'

const PAGE = '/_app/_shell/projects/$projectId'
/** The import page is the project's too: the filter names it there (UI review polish). */
const IMPORT_PAGE = '/_app/_shell/projects/$projectId_/import-boq'

/** The filter's place while it loads, the same size as the select, so the top bar holds still. */
export function FilterSkeleton() {
  return <Skeleton className="h-9 w-[168px] shrink-0 rounded-lg" />
}

/** One project and nothing to pick: the same box, with the name and no menu. */
function FixedProject({ name, compact }: { name: string; compact: boolean }) {
  return (
    <p
      title={name}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-lg border bg-background px-3',
        compact ? 'h-11 max-w-[42%] shrink text-xs' : 'h-9 max-w-[260px] text-[13px]',
      )}
    >
      <span
        className={cn(
          'font-bold text-[10px] text-muted-foreground uppercase tracking-[0.04em]',
          compact && 'sr-only',
        )}
      >
        Project<span className="sr-only">:</span>
      </span>
      <span className="truncate font-semibold text-foreground">{name}</span>
    </p>
  )
}

/** The project page's id and tab, when that's where the filter is. */
function useProjectPage() {
  return useRouterState({
    select: (state) => {
      const match = state.matches.find((m) => m.routeId === PAGE || m.routeId === IMPORT_PAGE)
      if (!match) return null
      return {
        projectId: (match.params as { projectId: string }).projectId,
        // From the import page, another project opens on its BoQ.
        tab:
          match.routeId === IMPORT_PAGE
            ? ('boq' as const)
            : (match.search as { tab?: 'activity' }).tab,
      }
    },
    structuralSharing: true,
  })
}

/**
 * The top bar's project filter (decision 0030, pattern): "All projects" or one project, beside
 * the company switcher. A native select, so phones open their own picker and the keyboard can
 * type to find one. On Home it filters the tiles and queues (roles whose Home has project parts);
 * on a project's page it shows that project, and picking another opens it on the same tab.
 * Hidden while the organization has no project in view. The top bar has a copy per screen size;
 * only the one with `sync` keeps the address in step, so a dropped project toasts once.
 */
export function ProjectFilter({ compact, sync = false }: { compact: boolean; sync?: boolean }) {
  const id = useId()
  const me = useMe()
  const access = useEffectiveAccess()
  const page = useProjectPage()
  const navigate = useNavigate()
  const current = useCurrentProject()
  useProjectSync(page === null, sync)
  // The page's own project, even when it isn't among the options (archived, another company).
  const onPage = useQuery({ ...projectQuery(page?.projectId ?? ''), enabled: false }).data

  if (!page && !homeHasProjectParts(access)) return null
  if (current.status === 'pending') {
    return compact ? null : <FilterSkeleton />
  }
  if (current.options.length === 0 && !page) return null
  const listed = page !== null && current.options.some((p) => p.id === page.projectId)
  // Limited to one project (decision 0030): nothing to choose, so a fixed label. On the page of
  // a project that isn't an option (an archived one in the limit), the select below names it.
  const [single] = current.options
  if (me.member?.projectIds && current.options.length === 1 && single && (!page || listed)) {
    return <FixedProject name={single.name} compact={compact} />
  }

  // The page's project when it isn't an option; a page whose project didn't load (gone, or out
  // of view) reads All projects.
  const extra = page && !listed ? onPage : undefined
  const value = page ? (listed || extra ? page.projectId : '') : (current.project?.id ?? '')
  const onChange = (next: string) => {
    if (!page) return current.select(next || null)
    if (!next)
      return void navigate({ to: '/projects', search: (prev) => ({ entity: prev.entity }) })
    void navigate({
      to: '/projects/$projectId',
      params: { projectId: next },
      search: (prev) => ({ entity: prev.entity, tab: page.tab }),
    })
  }

  return (
    <div
      className={cn(
        'relative flex min-w-0 items-center rounded-lg border bg-background transition-colors focus-within:outline-solid focus-within:outline-2 focus-within:outline-ring hover:border-input-hover',
        compact ? 'h-11 max-w-[42%] shrink' : 'h-9 max-w-[260px]',
      )}
    >
      {!compact && (
        <span
          aria-hidden
          className="pl-3 font-bold text-[10px] text-muted-foreground uppercase tracking-[0.04em]"
        >
          Project
        </span>
      )}
      <label htmlFor={id} className="sr-only">
        Project
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent pr-8 font-semibold text-foreground outline-none',
          // On phones the select covers the border too: a full 44 px to tap.
          compact ? '-my-px h-11 pl-3 text-xs' : 'h-full pl-2 text-[13px]',
        )}
      >
        <option value="">All projects</option>
        {page && extra && <option value={page.projectId}>{extra.name}</option>}
        {current.options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none absolute right-2.5 size-3.5 text-muted-foreground"
      />
    </div>
  )
}
