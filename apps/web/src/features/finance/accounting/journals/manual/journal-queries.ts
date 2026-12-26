import type { QueryClient } from '@tanstack/react-query'
import type { ApprovalActionKey, JournalDraft, SaveDraftInput, SendDraftInput } from '@vento/shared'
import { isRetryable, retryDelay } from '@/features/import/send-rows'
import { client } from '@/lib/orpc'
import { draftQuery, draftsKey, journalsKey } from '../journals-queries'

/*
 * The sheet's writes (plan §4). A dropped connection or a busy server is tried again, twice,
 * after a growing pause: a new draft carries its client key, so a create whose answer was lost
 * comes back as the same draft rather than a second one; a change carries its version.
 */

const RETRIES = 2
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** `onRetry` hears each new try: a later refusal may then be the lost answer's own doing. */
export async function withRetry<T>(
  call: () => Promise<T>,
  onRetry: () => void = () => {},
  wait = pause,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call()
    } catch (error) {
      if (attempt >= RETRIES || !isRetryable(error)) throw error
      await wait(retryDelay(error, attempt))
      onRetry()
    }
  }
}

export const saveDraft = (input: SaveDraftInput, onRetry?: () => void) =>
  withRetry(() => client.accounting.journals.drafts.save(input), onRetry)

export const sendDraft = (input: SendDraftInput, onRetry?: () => void) =>
  withRetry(() => client.accounting.journals.drafts.send(input), onRetry)

export const discardDraft = (id: string, version: number) =>
  withRetry(() => client.accounting.journals.drafts.discard({ id, version }))

export const readDraft = (id: string) => client.accounting.journals.drafts.get({ id })

/** A draft as the server now has it: the sheet's copy and every list showing it. */
export function storeDraft(queryClient: QueryClient, draft: JournalDraft) {
  queryClient.setQueryData(draftQuery(draft.id).queryKey, draft)
  void queryClient.invalidateQueries({
    queryKey: draftsKey(),
    predicate: (q) => !isDraftGet(q.queryKey, draft.id),
  })
}

/** A posted or sent journal moves the chips; a posting also moves the list behind them. */
export function refreshJournals(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: journalsKey() })
}

function isDraftGet(key: readonly unknown[], id: string): boolean {
  return JSON.stringify(key) === JSON.stringify(draftQuery(id).queryKey)
}

export const approvalSubject = (id: string) => ({ type: 'journal_draft', id })

export const JOURNAL_ACTION: ApprovalActionKey = 'finance.journal.post'
