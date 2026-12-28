import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CloseChecklist, CompanyLock, LockInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { closeCompanyQuery } from './close-queries'

/** Where a refusal belongs: the reason field, or the sheet (look again, or it can't lock now). */
export type LockRefusal = { place: 'reason' | 'again' | 'settled'; message: string }

/** The list or the lock moved while the sheet was open: read again, the person locks again. */
const AGAIN = new Set(['checklist_changed', 'lock_changed'])

/** What the lock sends: the lock and every open item as the person saw them (plan §5 rule 6). */
export function lockInputOf(c: CompanyLock, list: CloseChecklist, reason?: string): LockInput {
  return {
    entityId: c.entityId,
    through: list.span.through,
    seenLockedThrough: c.lockedThrough,
    seenOpen: list.open,
    seenItems: list.items
      .filter((i) => i.state !== 'done')
      .map((i) => ({ key: i.key, amount: i.amount })),
    ...(reason && { reason }),
  }
}

/**
 * **Lock November**: no approval (Accounting edit). The company's new lock lands in the cache
 * from the answer; every ledger view is read again, since what's locked shows there.
 */
export function useLock(
  c: CompanyLock,
  on: { onLocked: () => void; onRefused: (r: LockRefusal) => void },
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: LockInput) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return client.accounting.close.lock(input)
    },
    onSuccess: (result) => {
      queryClient.setQueryData(closeCompanyQuery(c.entityId).queryKey, result.company)
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.key() })
      toast.success(result.notice)
      on.onLocked()
    },
    onError: (error) => {
      const reason = errorReason(error)
      const message = apiErrorMessage(error)
      // Whatever it was, the page reads the lock and the list again under the sheet.
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.close.key() })
      if (reason === 'reason_required') return on.onRefused({ place: 'reason', message })
      // A dropped connection has no reason: the same Lock can be tried again.
      on.onRefused({ place: !reason || AGAIN.has(reason) ? 'again' : 'settled', message })
    },
  })
}
