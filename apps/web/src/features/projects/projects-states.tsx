import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, CloudOffIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { PROJECTS_COPY } from './project-words'
import { preloadProjectSheet } from './sheet/project-sheet-lazy'

/** Loading, in the final layout: table rows on desktop, cards on phones. */
export function ProjectsSkeleton({ phone }: { phone: boolean }) {
  const rows = [0, 1, 2, 3, 4]
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {rows.map((i) => (
          <div
            key={i}
            className="flex h-[112px] flex-col justify-center gap-2.5 rounded-[14px] border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-44" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="overflow-hidden rounded-[10px] border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {rows.map((i) => (
        <div key={i} className="flex h-[64px] items-center gap-4 border-b px-5 last:border-b-0">
          <div className="flex w-[24%] flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-3.5 w-[16%]" />
          <div className="flex w-[18%] flex-col gap-1.5">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-1.5 w-full" />
          </div>
          <div className="flex w-[24%] flex-col gap-1.5">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
          <Skeleton className="ml-auto h-3.5 w-20" />
        </div>
      ))}
    </div>
  )
}

export function NewProjectButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onPointerEnter={preloadProjectSheet}
      onFocus={preloadProjectSheet}
      onClick={onClick}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {PROJECTS_COPY.newProject}
    </Button>
  )
}

type EmptyProps = {
  filtered: boolean
  archivedOnly: boolean
  companyName: string | null
  onClear: () => void
  onAllCompanies: () => void
  onNew: (() => void) | null
}

/** No rows: filters matched nothing, the company has none, or there are none at all. */
export function ProjectsEmpty({
  filtered,
  archivedOnly,
  companyName,
  onClear,
  onAllCompanies,
  onNew,
}: EmptyProps) {
  if (filtered) {
    return (
      <EmptyState
        icon={archivedOnly ? Building2Icon : SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {archivedOnly ? 'Show all projects' : PROJECTS_COPY.clearFilters}
          </Button>
        }
      >
        {archivedOnly ? PROJECTS_COPY.archivedEmpty : PROJECTS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  if (companyName) {
    return (
      <EmptyState
        icon={Building2Icon}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {onNew && <NewProjectButton onClick={onNew} />}
            <Button variant="outline" onClick={onAllCompanies} className="max-md:h-11">
              Show all companies
            </Button>
          </div>
        }
      >
        No projects in {companyName} yet.
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={Building2Icon} action={onNew && <NewProjectButton onClick={onNew} />}>
      {PROJECTS_COPY.empty}
    </EmptyState>
  )
}

export function ProjectsError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{PROJECTS_COPY.loadError}</span>
    </EmptyState>
  )
}
