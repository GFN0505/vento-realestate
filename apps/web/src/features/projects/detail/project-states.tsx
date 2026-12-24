import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, CloudOffIcon } from 'lucide-react'
import { PROJECTS_COPY } from '../project-words'

/** Not found (another organization's or company's project), or a load that failed. */
export function ProjectLoadError({
  error,
  retrying,
  onRetry,
}: {
  error: unknown
  retrying: boolean
  onRetry: () => void
}) {
  if (isNotFound(error)) {
    return (
      <EmptyState icon={Building2Icon}>
        <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
          Project not found
        </h1>
        {PROJECTS_COPY.notFound}
      </EmptyState>
    )
  }
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
        Project couldn't load
      </h1>
      <span role="alert">{PROJECTS_COPY.projectLoadError}</span>
    </EmptyState>
  )
}

/** The page's final layout in grey: header, facts, plan, and activity. */
export function ProjectSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-3.5 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex h-[92px] flex-col justify-center gap-2 rounded-[10px] border bg-card px-4 max-sm:last:col-span-2"
          >
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
        <div className="flex flex-col gap-3 rounded-[10px] border bg-card p-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
        <div className="hidden flex-col gap-3 rounded-[10px] border bg-card p-5 lg:flex">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-3.5 w-4/5" />
          <Skeleton className="h-3.5 w-3/5" />
        </div>
      </div>
    </div>
  )
}
