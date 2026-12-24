import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LandHomeError } from '@/features/land/home/land-home-error'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { isPositive } from '../costs/money-words'
import { projectsHomeQuery } from '../projects-queries'
import { BUDGET_PANEL_COPY, budgetRow } from './budget-words'
import { useHomeFilter } from './use-home-filter'

const viewAll =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * The MD's *Budget variance* (board ExecutiveHome; plan §8): each project's budget and what's
 * spent against it, largest overrun first, rose when over, and "Revised from …" when it moved
 * from the original. Follows the company and project filters. Spending is ₦0 until purchasing
 * (slice 4), and the panel says so.
 */
export function BudgetPanel() {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(projectsHomeQuery('executive', entityId, projectId))
  const budget = home.data?.executive?.budget

  if (home.isError && !home.data) {
    return (
      <LandHomeError
        message={BUDGET_PANEL_COPY.loadError}
        onRetry={() => void home.refetch()}
        retrying={home.isFetching}
      />
    )
  }
  // Bars only once something is spent; until then the purchasing line says why (UI review U6).
  const spending = budget?.items.some((i) => isPositive(i.spent)) ?? false
  // Without BoQ and budget the server sends no part: nothing to show.
  if (home.data && !budget) return null

  return (
    <HomePanel
      title={BUDGET_PANEL_COPY.title}
      aside={
        budget && budget.total > 0 ? (
          <Link to="/projects" preload="intent" className={viewAll}>
            {BUDGET_PANEL_COPY.viewAll}
          </Link>
        ) : undefined
      }
    >
      {!budget ? (
        <div aria-hidden className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-1.5 w-full" />
              <Skeleton className="h-3 w-52" />
            </div>
          ))}
        </div>
      ) : budget.items.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <HomePanelNote>{BUDGET_PANEL_COPY.empty}</HomePanelNote>
          <Button asChild variant="outline" className="max-md:h-11">
            <Link to="/projects">{BUDGET_PANEL_COPY.goToProjects}</Link>
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <ul className="grid gap-x-8 gap-y-1 lg:grid-cols-2">
            {budget.items.map((item) => {
              const row = budgetRow(item)
              return (
                <li key={item.projectId}>
                  <Link
                    to="/projects/$projectId"
                    params={{ projectId: item.projectId }}
                    search={{ tab: 'budget' }}
                    preload="intent"
                    className="-mx-2 flex flex-col gap-1.5 rounded-lg px-2 py-2 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate font-medium">{item.name}</span>
                      {row.over && (
                        <span className="shrink-0 font-semibold text-status-rose-fg tabular-nums">
                          {row.over}
                        </span>
                      )}
                    </span>
                    {spending && (
                      <span
                        aria-hidden
                        className="block h-1.5 overflow-hidden rounded-full bg-muted"
                      >
                        <span
                          className={cn(
                            'block h-full rounded-full',
                            row.over ? 'bg-status-rose' : 'bg-primary',
                          )}
                          style={{ width: `${row.width}%` }}
                        />
                      </span>
                    )}
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {row.spent}
                      {row.revised && ` · ${row.revised}`}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {budget.costsFrom === 'none' && (
            <HomePanelNote>{BUDGET_PANEL_COPY.costsFromNone}</HomePanelNote>
          )}
        </div>
      )}
    </HomePanel>
  )
}
