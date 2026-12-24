import { Link } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { errorReason } from '@vento/ui/lib/api-errors'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon, ChevronRightIcon, CircleAlertIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { REGISTER_COPY } from './register-words'
import { StartRefused } from './use-register-import'

const box = 'rounded-lg border bg-muted/40 px-4 py-3 text-sm'
const link =
  'w-fit rounded-sm font-semibold text-link text-sm underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** Why this person can't import here: a read-only project, or not an owner or admin. */
export function CantImport({ readOnly }: { readOnly: boolean }) {
  return (
    <p role="status" className={box}>
      {readOnly
        ? 'This project is read-only, so sales can’t be imported into it.'
        : 'Only owners and admins can import sales. Ask an owner or admin.'}
    </p>
  )
}

/** "← Parkview Residences": back to the project's units (asks first mid-import). */
export function BackToUnits({ projectId, name }: { projectId: string; name: string }) {
  return (
    <Link
      to="/sales/units"
      search={{ project: projectId }}
      className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-muted-foreground text-sm outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {name}
    </Link>
  )
}

/** Opened with no project in the top bar: pick the one whose register this is. */
export function PickProject() {
  const projects = useCurrentProject()
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <PageHeader title={REGISTER_COPY.title} description={REGISTER_COPY.pickProject} />
      {projects.status !== 'success' ? (
        <Skeleton aria-hidden className="h-40 w-full rounded-[10px]" />
      ) : projects.options.length === 0 ? (
        <p className={box}>No projects yet. Add a project first, then import its sales register.</p>
      ) : (
        <ul aria-label="Projects" className="flex flex-col divide-y rounded-[10px] border bg-card">
          {projects.options.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => projects.select(p.id)}
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left font-medium text-sm outline-hidden hover:bg-muted/60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
              >
                {p.name}
                <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * Why the rows didn't go. The file and mapping stay. Three imports already waiting (CONFLICT
 * `too_many_imports`) gets the way out: Import history, to continue or cancel one.
 */
export function StartProblem({ error, onHistory }: { error: unknown; onHistory: () => void }) {
  if (!error) return null
  return (
    <div className="flex flex-col gap-2">
      {error instanceof StartRefused ? (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : (
        <SaveErrorAlert error={error} />
      )}
      {errorReason(error) === 'too_many_imports' && (
        <button type="button" onClick={onHistory} className={link}>
          Open import history
        </button>
      )}
    </div>
  )
}
