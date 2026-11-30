import { ORPCError } from '@orpc/client'
import { errorReason, isNetworkFailure } from '@/lib/error-data'

// What the outbox does with a failed send (decision 0031): try again later, wait for the same
// person to sign in, upload some photos again, or keep the entry with the server's reason.
// Refusals are never dropped silently: the copy tells the person to copy their text first.

export type SendOutcome =
  | { kind: 'retry' }
  | { kind: 'pause' }
  | { kind: 'reupload'; fileIds: string[] }
  | { kind: 'refused'; reason: string; message: string }

const keep = 'Copy your text before removing this entry.'

function fileIds(error: ORPCError<string, unknown>): string[] {
  const data = error.data
  if (typeof data !== 'object' || data === null || !('fileIds' in data)) return []
  const ids = (data as { fileIds: unknown }).fileIds
  return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : []
}

export function classifySendError(error: unknown, projectName: string): SendOutcome {
  if (isNetworkFailure(error) || !(error instanceof ORPCError)) return { kind: 'retry' }
  const reason = errorReason(error) ?? error.code.toLowerCase()
  if (error.code === 'UNAUTHORIZED') return { kind: 'pause' }
  if (error.status >= 500 || error.code === 'TOO_MANY_REQUESTS') return { kind: 'retry' }
  // The tab is reloading into the session's organization; this entry waits for its own.
  if (reason === 'organization_changed' || reason === 'access_changed') return { kind: 'retry' }
  if (reason === 'file_unavailable') {
    const ids = fileIds(error)
    if (ids.length > 0) return { kind: 'reupload', fileIds: ids }
  }
  const refused = (message: string) => ({ kind: 'refused', reason, message }) as const
  switch (reason) {
    case 'project_archived':
      return refused(`${projectName} was archived. ${keep}`)
    case 'entity_archived':
      return refused(`The company that owns ${projectName} was archived. ${keep}`)
    case 'other_person':
    case 'client_id_taken':
      return refused(`This entry was saved by someone else on this phone. ${keep}`)
    case 'permission':
      return refused(`You can no longer add diary entries. ${keep}`)
  }
  if (error.code === 'NOT_FOUND') {
    return refused(`You no longer have access to ${projectName}. ${keep}`)
  }
  if (error.code === 'FORBIDDEN') return refused(`${error.message} ${keep}`)
  // waited_too_long, entry_date, delay_note and the rest: the server's own words.
  return refused(error.defined ? error.message : `This entry couldn't be saved. ${keep}`)
}

/** 5 s, 10 s, 20 s… capped at 2 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(0, attempts - 1), 120_000)
}
