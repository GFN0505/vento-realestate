import { useQuery } from '@tanstack/react-query'
import type { EntityAccess, Me } from '@vento/shared'
import { SearchIcon } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { featuresOf } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { ProjectRow } from './project-row'

type Named = { id: string; name: string }

/** Whether "Some projects" is offered, and the names already known (a member's own projects). */
export type ProjectChoice = {
  /** Projects is available and the granter can view it, so the list can load. */
  canPick: boolean
  /**
   * The projects the granter can give when limited to projects (their active ones: archived
   * projects stay in their own limit but can't be given); null = not limited to projects.
   */
  limits: readonly string[] | null
  known: readonly Named[]
}

/**
 * "Some projects" is offered when Projects is available and the granter can view it (spec), or
 * when the person already has a project limit, so it shows as it is.
 */
export function projectChoice(me: Me, access?: EntityAccess): ProjectChoice | null {
  const own = me.member
  const canPick =
    own !== null && featuresOf(me).has('projects') && can(own.permissions, 'projects', 'view')
  const known = access?.kind === 'projects' ? access.projects : []
  if (!canPick && known.length === 0) return null
  const limits = own?.projects?.filter((p) => !p.archived).map((p) => p.id) ?? null
  return { canPick, limits, known }
}

/** Past this many, a search box helps find one. */
const SEARCH_FROM = 8
const PAGE_SIZE = 100

/** The first 100 projects in the granter's access, by name (the field and the invite line). */
export function accessProjectsQuery(enabled: boolean) {
  return {
    ...orpc.projects.options.queryOptions({ input: { pageSize: PAGE_SIZE } }),
    enabled,
    staleTime: 30_000,
  }
}

function useProjectOptions(enabled: boolean, q: string) {
  const all = useQuery(accessProjectsQuery(enabled))
  // Up to 100 are filtered here; past that, the server searches.
  const capped = (all.data?.total ?? 0) > PAGE_SIZE
  const found = useQuery({
    ...orpc.projects.options.queryOptions({ input: { pageSize: 20, q } }),
    enabled: enabled && capped && q !== '',
    staleTime: 30_000,
  })
  return { all, found: capped && q ? found : null }
}

type Props = {
  name: string
  value: readonly string[]
  onChange: (ids: readonly string[]) => void
  choice: ProjectChoice
  error?: string | null
}

/**
 * Some projects (decision 0030): a searchable tick list of the projects in the granter's own
 * access. A granter limited to one project sees it as fixed text.
 */
export function ProjectAccessField({ name, value, onChange, choice, error }: Props) {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 300)
  const { all, found } = useProjectOptions(choice.canPick, q)

  if (choice.canPick && all.isPending) return <Skeleton className="h-16 w-full" />
  if (choice.canPick && all.isError) {
    return (
      <p className="text-muted-foreground text-sm">
        Projects couldn't load.{' '}
        <button
          type="button"
          onClick={() => void all.refetch()}
          className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
        >
          Try again
        </button>
      </p>
    )
  }
  const loaded = all.data?.items ?? []
  // The person's own projects stay listed (ticked) even past the first 100 or once archived.
  const merged = [
    ...choice.known,
    ...loaded.filter((p) => !choice.known.some((k) => k.id === p.id)),
  ]
  const only = choice.limits?.length === 1 && merged.length === 1 ? merged[0] : undefined
  if (only) return <span className="text-sm">{only.name}</span>
  const archived = archivedOf(choice, all.data)
  const needle = q.toLowerCase()
  const shown = found
    ? (found.data?.items ?? [])
    : merged.filter((p) => !needle || p.name.toLowerCase().includes(needle))
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...value, id] : value.filter((x) => x !== id))

  return (
    <div className="flex flex-col gap-1.5">
      {merged.length > SEARCH_FROM && (
        <div className="relative">
          <SearchIcon
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            name={`${name}-search`}
            aria-label="Find a project"
            placeholder="Find a project"
            autoComplete="off"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter here finds; it never sends the form.
              if (event.key === 'Enter') event.preventDefault()
            }}
            className="h-9 pl-8 max-md:h-11"
          />
        </div>
      )}
      {merged.length === 0 ? (
        <p className="px-2 text-muted-foreground text-sm">No projects yet.</p>
      ) : shown.length === 0 ? (
        <p className="px-2 text-muted-foreground text-sm" aria-live="polite">
          No projects match “{text.trim()}”.
        </p>
      ) : (
        <ul aria-label="Projects" className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
          {shown.map((project) => (
            <ProjectRow
              key={project.id}
              id={`${name}-${project.id}`}
              name={project.name}
              checked={value.includes(project.id)}
              archived={archived.has(project.id)}
              invalid={Boolean(error)}
              onChange={(on) => toggle(project.id, on)}
            />
          ))}
        </ul>
      )}
      {value.length > 0 && (
        <p className="px-2 text-muted-foreground text-xs" aria-live="polite">
          {value.length === 1 ? '1 project chosen' : `${value.length} projects chosen`}
        </p>
      )}
    </div>
  )
}

/**
 * The person's projects missing from the granter's choices once all of them have loaded: they
 * were archived. Projects past the first 100 can't be told apart, so they stay plain rows.
 */
function archivedOf(
  choice: ProjectChoice,
  options: { items: readonly Named[]; total: number } | undefined,
): ReadonlySet<string> {
  if (!choice.canPick || !options || options.total > options.items.length) return new Set()
  const active = new Set(options.items.map((p) => p.id))
  return new Set(choice.known.filter((p) => !active.has(p.id)).map((p) => p.id))
}
