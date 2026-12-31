import { useQueryClient } from '@tanstack/react-query'
import { APPROVAL_COPY, SETTLEMENTS_ASKED_MESSAGE } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { meQuery } from '@/features/account/api'
import { client, orpc } from '@/lib/orpc'
import { invalidatePaystack } from './paystack-queries'

export type PaystackAction = 'cancel' | 'retry' | 'retry-events' | 'read-settlements' | 'disconnect'

/** Paystack is read after the response; the card and panel look again once it has had time. */
const READ_AGAIN_MS = 15_000

/** "Trying 2 buyers' accounts again". */
export const retryNotice = (queued: number) =>
  queued === 1 ? "Trying 1 buyer's account again" : `Trying ${queued} buyers' accounts again`

/** "Checking 2 payments with Paystack again" (Finance slice 12). */
export const retryEventsNotice = (queued: number) =>
  queued === 1
    ? 'Checking 1 payment with Paystack again'
    : `Checking ${queued} payments with Paystack again`

/**
 * The card's and the panel's writes: **Cancel request** (the waiting connection), **Try again**
 * (one failed buyer's account, or all of them; slice 12, the payments Paystack couldn't confirm),
 * **Read settlements now** (slice 13) and **Disconnect**. Each runs once at a time, says what happened, and reads the cards again
 * whether it worked or not (a refusal means the card on screen is out of date).
 */
export function usePaystackActions() {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<{ kind: PaystackAction; key: string } | null>(null)
  // State lags a fast second tap; the ref doesn't.
  const running = useRef(false)

  async function run(kind: PaystackAction, key: string, job: () => Promise<void>) {
    if (running.current) return false
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR)
      return false
    }
    running.current = true
    setPending({ kind, key })
    try {
      await job()
      return true
    } catch (error) {
      toastApiError(error)
      return false
    } finally {
      running.current = false
      setPending(null)
      // Try again gives accounts out again: the cards and the panel poll afresh.
      invalidatePaystack(queryClient, { poll: kind === 'retry' })
    }
  }

  return {
    pending,
    cancelRequest: (requestId: string) =>
      run('cancel', requestId, async () => {
        await client.approvals.cancel({ id: requestId })
        toast.success(APPROVAL_COPY.requestCancelled)
        void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
        void queryClient.invalidateQueries({ queryKey: meQuery().queryKey })
      }),
    retry: (entityId: string, ids?: string[]) =>
      run('retry', ids?.[0] ?? entityId, async () => {
        const out = await client.paystack.retryVirtualAccounts({ entityId, ids })
        toast.success(retryNotice(out.queued))
      }),
    retryEvents: (entityId: string) =>
      run('retry-events', entityId, async () => {
        const out = await client.paystack.retryEvents({ entityId })
        toast.success(retryEventsNotice(out.queued))
      }),
    readSettlements: (entityId: string) =>
      run('read-settlements', entityId, async () => {
        await client.paystack.readSettlements({ entityId })
        toast.success(SETTLEMENTS_ASKED_MESSAGE)
        setTimeout(() => invalidatePaystack(queryClient), READ_AGAIN_MS)
      }),
    disconnect: (connectionId: string, version: number) =>
      run('disconnect', connectionId, async () => {
        const out = await client.paystack.disconnect({ connectionId, version })
        toast.success(out.notice)
      }),
  }
}

export type PaystackActions = ReturnType<typeof usePaystackActions>
