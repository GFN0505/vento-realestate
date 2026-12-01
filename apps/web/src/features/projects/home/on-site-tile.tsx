import { Link } from '@tanstack/react-router'
import type { ProjectsHome } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { onSiteDetail, PROJECTS_HOME_COPY } from './projects-home-words'

const link =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/** "84 workers": the number large, the word quieter. */
export const workersValue = (n: number) => (
  <>
    {n.toLocaleString('en-NG')}
    <span className="ml-1.5 font-medium font-sans text-base text-muted-foreground tracking-normal">
      {n === 1 ? 'worker' : 'workers'}
    </span>
  </>
)

function onSite(canAdd: boolean) {
  return (home: ProjectsHome): Figure | null | 'unavailable' => {
    const s = home.pm?.onSite
    if (s === null) return 'unavailable'
    if (!s || !home.hasProjects) return null
    if (s.entriesToday === 0) {
      return {
        value: '—',
        still: true,
        detail: (
          <span className="flex flex-col items-start">
            {PROJECTS_HOME_COPY.noDiaryToday}
            {canAdd && (
              <Link to="/diary/new" className={link}>
                {PROJECTS_HOME_COPY.addEntry}
              </Link>
            )}
          </span>
        ),
      }
    }
    return { value: workersValue(s.workersToday), detail: onSiteDetail(s), diary: {} }
  }
}

/**
 * On site today (spec "Role homes", PM tile 2): workers from today's entries (each area's latest,
 * summed), yesterday's and the week's delays; none yet: "No diary yet today" → Add diary entry.
 */
export function OnSiteTile(props: TileProps) {
  const canAdd = can(useEffectiveAccess().permissions, 'projects', 'create')
  return <ProjectsStatTile {...props} view="pm" figure={onSite(canAdd)} />
}
