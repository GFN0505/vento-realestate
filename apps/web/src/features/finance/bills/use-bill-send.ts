import { useQueryClient } from '@tanstack/react-query'
import type { Bill } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { billQuery, invalidateBills } from './bills-queries'

export const BILL_APPROVE = 'finance.bill.approve'

type Asking = {
  bill: Pick<Bill, 'id' | 'version' | 'number' | 'total' | 'entityId' | 'vendor'>
  chain: string | null
  blocked: string | null
}

/**
 * **Send for approval** (and Send again): a bill always goes through *Approve a bill* (money,
 * never without a rule), so the shared sheet asks **Why?** with who approves it. Nothing is
 * queued offline; a refusal stays in the sheet in the server's words.
 */
export function useBillSend(onSent?: (bill: Bill) => void) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState<Asking | null>(null)
  const [opening, setOpening] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  /** Reads who approves it at this total, then opens the sheet (Send stays off if nobody can). */
  async function start(bill: Asking['bill']) {
    setError(null)
    setOpening(true)
    try {
      const preview = await queryClient.fetchQuery(
        orpc.approvals.preview.queryOptions({
          input: {
            actionKey: BILL_APPROVE,
            subject: { type: 'vendor_bill', id: bill.id },
            entityId: bill.entityId,
            ngnAmount: bill.total,
          },
          staleTime: 0,
        }),
      )
      setAsking({
        bill,
        chain: preview.needed ? preview.chain : null,
        blocked: preview.needed ? preview.blocked : null,
      })
    } catch {
      // Who approves couldn't be read: the sheet still opens and the server decides.
      setAsking({ bill, chain: null, blocked: null })
    } finally {
      setOpening(false)
    }
  }

  async function send(reason: string) {
    if (!asking) return
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const out = await client.finance.bills.send({
        id: asking.bill.id,
        version: asking.bill.version,
        reason,
      })
      queryClient.setQueryData(billQuery(out.bill.id).queryKey, out.bill)
      invalidateBills(queryClient)
      toast.success(out.notice)
      setAsking(null)
      onSent?.(out.bill)
    } catch (caught) {
      setError(caught)
      if (errorReason(caught) !== 'stale') {
        void queryClient.invalidateQueries({ queryKey: billQuery(asking.bill.id).queryKey })
        return
      }
      // Someone changed it: the sheet starts again from the bill as it is now, with the reason
      // kept, or closes when it can't be sent any more (the page says why).
      const fresh = await queryClient
        .fetchQuery({ ...billQuery(asking.bill.id), staleTime: 0 })
        .catch(() => null)
      if (fresh && fresh.status === 'draft' && fresh.can.send) {
        setAsking((a) => (a ? { ...a, bill: fresh } : a))
      } else {
        setAsking(null)
        setError(null)
        toast.error(apiErrorMessage(caught))
      }
    } finally {
      setPending(false)
    }
  }

  return {
    asking,
    opening,
    pending,
    error,
    start: (bill: Asking['bill']) => void start(bill),
    send: (reason: string) => void send(reason),
    stop: () => {
      setAsking(null)
      setError(null)
    },
  }
}
