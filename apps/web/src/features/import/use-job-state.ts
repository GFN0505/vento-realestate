import { type QueryKey, type UseQueryOptions, useQuery } from '@tanstack/react-query'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { FLOW_COPY } from './import-copy'

export type JobState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'staged' }
  /** Imported (or undone) already, or waiting for approval (decision 0038): its summary. */
  | { kind: 'imported' }
  /** Not this person's, not on this project, cancelled or gone: say so (S4, C3). */
  | { kind: 'gone'; message: string }

type Options<T, E, K extends QueryKey> = UseQueryOptions<T, E, T, K>

/** The kind's three reads, made for this job and project. */
export type JobQueries<
  C,
  W extends { items: readonly { id: string; projectId: string }[] },
  H extends { items: readonly { id: string; status: string }[] },
  E,
  K1 extends QueryKey,
  K2 extends QueryKey,
  K3 extends QueryKey,
> = {
  /** The job's counts: the server refuses someone else's job. */
  counts: Options<C, E, K1>
  /** The person's own waiting imports, with their project. */
  waiting: Options<W, E, K2>
  /** The project's import history: imported or not. */
  history: Options<H, E, K3>
}

/**
 * What the job in the address is, for this person on this project (security S4; C3): their own
 * waiting import here (`staged`), one already imported here, or something to explain. Reads the
 * counts (the server refuses someone else's job), the person's waiting imports (whose project),
 * and the project's import history (imported or not).
 */
export function useJobState<
  C,
  W extends { items: readonly { id: string; projectId: string }[] },
  H extends { items: readonly { id: string; status: string }[] },
  E,
  K1 extends QueryKey,
  K2 extends QueryKey,
  K3 extends QueryKey,
>(
  queries: JobQueries<C, W, H, E, K1, K2, K3>,
  projectId: string,
  job: string | undefined,
  active: boolean,
): JobState {
  const on = active && Boolean(job)
  const counts = useQuery({ ...queries.counts, enabled: on })
  const waiting = useQuery({ ...queries.waiting, enabled: on })
  const history = useQuery({ ...queries.history, enabled: on })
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
      return history.data ? { kind: 'gone', message: FLOW_COPY.cancelled } : { kind: 'loading' }
    }
    if (isNotFound(counts.error)) return { kind: 'gone', message: FLOW_COPY.elsewhere }
    return { kind: 'gone', message: FLOW_COPY.couldNotLoad }
  }
  if (waiting.data && counts.data) {
    return mine?.projectId === projectId
      ? { kind: 'staged' }
      : { kind: 'gone', message: FLOW_COPY.elsewhere }
  }
  return { kind: 'loading' }
}
