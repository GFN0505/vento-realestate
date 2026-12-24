import { ORPCError } from '@orpc/client'
import { dataString, errorReason } from '@vento/ui/lib/error-data'

/*
 * The words for a refused BoQ change (add, edit, removal, import, Undo; decision 0038), where
 * the server's own aren't the whole story: the per-minute limit says how long to wait, and a
 * change someone else is waiting on never tells this person to cancel it. The error keeps its
 * code and data, so `errorReason` and every alert that shows `apiErrorMessage` still work.
 */

/** "40 seconds", "a minute", "2 minutes". */
export function waitWords(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`
  const minutes = Math.ceil(seconds / 60)
  return minutes === 1 ? 'a minute' : `${minutes} minutes`
}

/** TOO_MANY_REQUESTS' wait, if that's what this is. */
export function retryAfter(error: unknown): number | null {
  if (!(error instanceof ORPCError) || error.code !== 'TOO_MANY_REQUESTS') return null
  const data: unknown = error.data
  const seconds =
    typeof data === 'object' && data !== null && 'retryAfterSeconds' in data
      ? Number(data.retryAfterSeconds)
      : Number.NaN
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60
}

/** The maker's own waiting request (`waiting_for_approval` with `requestId`): theirs to cancel. */
export function ownWaitingRequest(error: unknown): string | null {
  return errorReason(error) === 'waiting_for_approval' ? dataString(error, 'requestId') : null
}

export const REFUSAL_COPY = {
  someoneElsesItem:
    "Someone else's change to this item is waiting for approval. You can change it once it's decided.",
  someoneElsesUndo:
    'Someone has already asked to undo this import. It can be undone once that request is decided.',
  seeMyRequests: 'See my requests',
} as const

const reworded = (error: ORPCError<string, unknown>, message: string) =>
  new ORPCError(error.code, {
    message,
    data: error.data,
    status: error.status,
    defined: error.defined,
    cause: error,
  })

/**
 * The refusal as this person should read it. `too_many_waiting` and the maker's own
 * `waiting_for_approval` keep the server's words ("…Cancel the request first, or wait for the
 * decision.").
 */
export function boqRefusal(error: unknown, about: 'item' | 'undo'): unknown {
  if (!(error instanceof ORPCError)) return error
  const wait = retryAfter(error)
  if (wait !== null) {
    return reworded(error, `Too many BoQ changes in a minute. Try again in ${waitWords(wait)}.`)
  }
  if (errorReason(error) === 'waiting_for_approval' && !ownWaitingRequest(error)) {
    return reworded(
      error,
      about === 'item' ? REFUSAL_COPY.someoneElsesItem : REFUSAL_COPY.someoneElsesUndo,
    )
  }
  return error
}
