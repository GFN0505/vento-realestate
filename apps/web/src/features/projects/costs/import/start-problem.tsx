import { Link } from '@tanstack/react-router'
import { errorReason } from '@vento/ui/lib/api-errors'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { CircleAlertIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { StartProblem as Refused } from './use-start-import'

/**
 * Why the rows didn't go. The history opens over this page, so the file and mapping stay. Three imports already waiting (CONFLICT `too_many_imports`) gets the
 * way out: Import history, which lists your waiting imports on every project (C4) to continue
 * or cancel.
 */
export function StartProblem({ error, projectId }: { error: unknown; projectId: string }) {
  if (!error) return null
  return (
    <div className="flex flex-col gap-2">
      {error instanceof Refused ? (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : (
        <SaveErrorAlert error={error} />
      )}
      {errorReason(error) === 'too_many_imports' && (
        <Link
          to="/projects/$projectId/import-boq"
          params={{ projectId }}
          search={(prev) => ({ ...prev, imports: true })}
          className="w-fit rounded-sm font-semibold text-link text-sm underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
        >
          Open import history
        </Link>
      )}
    </div>
  )
}
