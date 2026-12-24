import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ProjectsHome } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { Skeleton } from '@vento/ui/ui/skeleton'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canCreateProjects } from '@/lib/can-create-projects'
import { type HomeView, projectsHomeQuery } from '../projects-queries'
import { PROJECTS_HOME_COPY } from './projects-home-words'
import { useHomeFilter } from './use-home-filter'

const link =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2'

export type TileProps = { label: string; icon: ReactNode }

/**
 * Where the tile goes: the one project (or its Issues tab), the list (on Behind when any are),
 * or the Site diary (on Issues for the issues tile). `still`: the detail holds its own action, so the tile isn't
 * a link.
 */
export type Figure = {
  value: ReactNode
  detail: ReactNode
  projectId?: string
  /** With projectId: open this tab of the project (Issues, on Open). */
  tab?: 'issues'
  behind?: boolean
  diary?: { filter?: 'issues' }
  /** Slice 4: a purchase order's page (the *POs in approval* tile's oldest). */
  po?: string
  still?: boolean
}

type Props = TileProps & {
  view: HomeView
  /**
   * null: nothing to show yet (no project in view); `unavailable`: the part isn't in this
   * organization's plan (the site diary), so the tile stays as it was before it shipped.
   */
  figure: (home: ProjectsHome) => Figure | null | 'unavailable'
}

/**
 * A Projects number on Home from `projects.home`, within the company and project filters:
 * loading and error in the tile's own shape, "Create your first project" before any, then the
 * figure. The whole tile opens what it counts.
 */
export function ProjectsStatTile({ label, icon, view, figure }: Props) {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(projectsHomeQuery(view, entityId, projectId))
  const canCreate = canCreateProjects(useEffectiveAccess().permissions, useMe())
  const data = home.data

  if (!data) {
    return (
      <StatCard
        label={label}
        icon={icon}
        value={home.isError ? undefined : <Skeleton className="inline-block h-[0.8em] w-10" />}
        detail={
          home.isError ? (
            <button
              type="button"
              onClick={() => void home.refetch()}
              disabled={home.isFetching}
              className={link}
            >
              Couldn't load. Try again
            </button>
          ) : (
            <Skeleton className="h-3 w-32" />
          )
        }
      />
    )
  }

  const shown = figure(data)
  if (shown === 'unavailable') return <StatCard label={label} icon={icon} />
  if (!shown) {
    return (
      <StatCard
        label={label}
        icon={icon}
        value="—"
        detail={
          canCreate && !data.hasProjects ? (
            <Link to="/projects" search={{ sheet: 'new' }} className={link}>
              {PROJECTS_HOME_COPY.firstProject}
            </Link>
          ) : (
            PROJECTS_HOME_COPY.noProjects
          )
        }
      />
    )
  }

  const tileClass =
    'group flex rounded-xl outline-hidden transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0'
  const card = (
    <StatCard
      label={label}
      icon={icon}
      value={
        <>
          {shown.value}
          <span className="sr-only">.</span>
        </>
      }
      detail={shown.detail}
      className="w-full group-hover:border-input-hover"
    />
  )
  if (shown.still) return card
  if (shown.po) {
    return (
      <Link
        to="/purchase-orders/$poId"
        params={{ poId: shown.po }}
        preload="intent"
        className={tileClass}
      >
        {card}
      </Link>
    )
  }
  if (shown.diary) {
    return (
      <Link
        to="/diary"
        search={{ filter: shown.diary.filter }}
        preload="intent"
        className={tileClass}
      >
        {card}
      </Link>
    )
  }
  return shown.projectId ? (
    <Link
      to="/projects/$projectId"
      params={{ projectId: shown.projectId }}
      search={shown.tab ? { tab: shown.tab } : {}}
      preload="intent"
      className={tileClass}
    >
      {card}
    </Link>
  ) : (
    <Link
      to="/projects"
      search={shown.behind ? { filter: 'behind' } : {}}
      preload="intent"
      className={tileClass}
    >
      {card}
    </Link>
  )
}
