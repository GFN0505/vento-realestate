import { useQuery } from '@tanstack/react-query'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { FLOW_COPY } from '@/features/import/import-copy'
import type { JobState } from '@/features/import/use-job-state'
import { registerCountsQuery, registerImportsQuery } from './register-queries'

/**
 * What the job in the address is, for this person on this project: their own staged import here
 * (`staged`: the history lists a staged job only to its creator), one already imported or undone
 * (its summary), or something to explain. The counts are refused for anyone else's job.
 */
export function useRegisterJob(
  projectId: string,
  job: string | undefined,
  active: boolean,
): JobState {
  const on = active && Boolean(job)
  const counts = useQuery({ ...registerCountsQuery(job ?? ''), enabled: on })
  const history = useQuery({ ...registerImportsQuery(projectId), enabled: on })
  if (!on) return { kind: 'none' }
  const listed = history.data?.items.find((j) => j.id === job)
  if (listed && (listed.status === 'imported' || listed.status === 'undone')) {
    return { kind: 'imported' }
  }
  if (counts.isError) {
    if (errorReason(counts.error) === 'job_not_staged') {
      return history.data ? { kind: 'gone', message: FLOW_COPY.cancelled } : { kind: 'loading' }
    }
    if (isNotFound(counts.error)) return { kind: 'gone', message: FLOW_COPY.elsewhere }
    return { kind: 'gone', message: FLOW_COPY.couldNotLoad }
  }
  if (counts.data && history.data) {
    return listed?.status === 'staged'
      ? { kind: 'staged' }
      : { kind: 'gone', message: FLOW_COPY.elsewhere }
  }
  return { kind: 'loading' }
}
