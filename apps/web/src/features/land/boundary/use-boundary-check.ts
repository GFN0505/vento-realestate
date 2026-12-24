import { ORPCError } from '@orpc/client'
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query'
import type { CheckBoundaryInput, NigerianState } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { type BoundaryDraft, soundRing, toBoundaryInput } from './boundary-values'

/** The server allows 60 checks a minute (plan §2); typing pauses are far longer than this. */
const SETTLE_MS = 400
/** The same beacons checked again within this reuse the answer (other parcels rarely move). */
const CHECK_STALE_MS = 2 * 60 * 1000

/** Refusals about these beacons: shown with the grid, never as a broken page. */
export type CheckRefusal = {
  reason: 'outside_nigeria' | 'boundary_too_large' | 'coordinate_system_unknown'
  message: string
  swapSuggested: boolean
}

const REFUSALS = new Set<string>([
  'outside_nigeria',
  'boundary_too_large',
  'coordinate_system_unknown',
])

function refusalOf(error: unknown): CheckRefusal | null {
  if (!(error instanceof ORPCError) || error.code !== 'BAD_REQUEST') return null
  const reason = errorReason(error)
  if (!reason || !REFUSALS.has(reason)) return null
  const data = error.data as { swapSuggested?: unknown } | undefined
  return {
    reason: reason as CheckRefusal['reason'],
    message: error.message,
    swapSuggested: data?.swapSuggested === true,
  }
}

const isRateLimited = (error: unknown) =>
  error instanceof ORPCError && error.code === 'TOO_MANY_REQUESTS'

function waitSeconds(error: unknown): number {
  const data = error instanceof ORPCError ? (error.data as { retryAfterSeconds?: unknown }) : null
  return typeof data?.retryAfterSeconds === 'number' ? data.retryAfterSeconds : 15
}

/**
 * `land.boundaries.check` while someone edits (debounced): where the beacons land, the map ring
 * and the overlap warnings. Only a sound ring is sent, never while offline. Too many checks in a
 * minute waits quietly and tries again; nothing typed is touched.
 */
export function useBoundaryCheck({
  draft,
  parcelId,
  state,
}: {
  draft: BoundaryDraft
  /** Edit boundary: leaves the parcel out of its own overlaps, and gives its state. */
  parcelId?: string
  /** Add parcel: the state chosen, for the outside-the-state warning. */
  state?: NigerianState
}) {
  const online = useOnline()
  const ready = draft.coordinateSystemId !== '' && soundRing(draft) !== null
  const request: CheckBoundaryInput | null = ready
    ? { ...(parcelId ? { parcelId } : { state }), boundary: toBoundaryInput(draft) }
    : null
  // By content, so an identical draft (an undo, a swap back) reuses the answer.
  const settledKey = useDebouncedValue(request ? JSON.stringify(request) : null, SETTLE_MS)
  const settled: CheckBoundaryInput | null = settledKey ? JSON.parse(settledKey) : null
  const current = settledKey !== null && settledKey === (request && JSON.stringify(request))

  const query = useQuery({
    ...orpc.land.boundaries.check.queryOptions({
      input: settled && online ? settled : skipToken,
      staleTime: CHECK_STALE_MS,
      placeholderData: keepPreviousData,
    }),
    retry: (count, error) => isRateLimited(error) && count < 3,
    retryDelay: (_, error) => waitSeconds(error) * 1000,
  })

  const error = query.error
  // While a retry waits, the rate limit is the failure reason rather than the error.
  const limited = [error, query.failureReason].find(isRateLimited)
  return {
    /** The latest answer; it may be for an earlier draft while the next one is on its way. */
    result: query.data,
    /** The answer is for exactly what's in the grid now. */
    current: current && !query.isPlaceholderData && query.data !== undefined,
    checking: ready && online && (query.isFetching || !current),
    refusal: query.isError ? refusalOf(error) : null,
    /** Paused by the rate limit: the server's own words, shown quietly. */
    paused: limited instanceof Error ? limited.message : null,
    /** Anything else (a dropped connection): a quiet line with Try again. */
    failed: query.isError && !refusalOf(error) && !isRateLimited(error),
    retry: () => void query.refetch(),
    offline: !online,
    ready,
  }
}

export type BoundaryCheck = ReturnType<typeof useBoundaryCheck>

/**
 * The beacons are somewhere they can't be (outside Nigeria) or shouldn't be (outside the state,
 * or where the system is used), for exactly what's in the grid: the swap or system notice is the
 * one thing to read, and the area line waits.
 */
export function misplaced(check: BoundaryCheck): boolean {
  if (check.refusal?.reason === 'outside_nigeria') return true
  const r = check.current ? check.result : undefined
  return Boolean(r && (r.outsideState || r.outsideAreaOfUse || r.swapSuggested))
}
