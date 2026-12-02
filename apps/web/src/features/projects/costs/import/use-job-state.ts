import { useQuery } from '@tanstack/react-query'
import { errorReason, isNotFound } from '@/lib/error-data'
import { importCountsQuery, importsQuery, waitingImportsQuery } from './import-queries'
import { IMPORT_COPY } from './import-words'

export type JobState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'staged' }
  /** Imported (or undone) already, or waiting for approval (decision 0038): its summary. */
  | { kind: 'imported' }
  /** Not this person's, not on this project, cancelled or gone: say so (S4, C3). */
  | { kind: 'gone'; message: string }

/**
 * What the job in the address is, for this person on this project (security S4; C3): their own
 * waiting import here (`staged`), one already imported here, or something to explain. Reads the
 * counts (the server refuses someone else's job), the person's waiting imports (whose project),
 * and the project's import history (imported or not).
 */
export function useJobState(projectId: string, job: string | undefined, active: boolean): JobState {
  const on = active && Boolean(job)
  const counts = useQuery({ ...importCountsQuery(job ?? ''), enabled: on })
  const waiting = useQuery({ ...waitingImportsQuery(), enabled: on })
  const history = useQuery({ ...importsQuery(projectId), enabled: on })
  if (!on) return { kind: 'none' }
  const mine = waiting.data?.items.find((j) => j.id === job)
  const listed = history.data?.items.find((j) => j.id === job)
  if (listed && ['imported', 'undone', 'waiting'].includes(listed.status)) {
    return { kind: 'imported' }
  }
  if (counts.isError) {
    const reason = errorReason(counts.error)
    // Moved on (or sent for approval): the history says where it went.
    if (reason === 'job_not_staged' || reason === 'job_waiting') {
      return history.data ? { kind: 'gone', message: IMPORT_COPY.cancelled } : { kind: 'loading' }
    }
    if (isNotFound(counts.error)) return { kind: 'gone', message: IMPORT_COPY.elsewhere }
    return {
      kind: 'gone',
      message: "This import couldn't load. Check your connection and try again.",
    }
  }
  if (waiting.data && counts.data) {
    return mine?.projectId === projectId
      ? { kind: 'staged' }
      : { kind: 'gone', message: IMPORT_COPY.elsewhere }
  }
  return { kind: 'loading' }
}
