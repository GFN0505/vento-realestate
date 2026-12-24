import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PoDetail, PoSendOutput } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { client } from '@/lib/orpc'
import { invalidateProcurement, poPreviewQuery, poQuery } from './procurement-queries'

/** What the approval line says (plan §9): the chain, or that it's issued at once. */
export function approvalLine(
  preview: { needed: false } | { needed: true; chain: string; blocked: string | null } | undefined,
): { text: string; blocked: boolean } | null {
  if (!preview) return null
  if (!preview.needed)
    return { text: 'No approval needed at this amount: it’s issued at once.', blocked: false }
  if (preview.blocked) return { text: preview.blocked, blocked: true }
  return { text: preview.chain, blocked: false }
}

/** After a send: the PO as the server has it, everything that reads it, and the inbox. */
export function afterSend(queryClient: ReturnType<typeof useQueryClient>, out: PoSendOutput) {
  queryClient.setQueryData(poQuery(out.po.id).queryKey, out.po)
  invalidateProcurement(queryClient)
  refreshApprovals(queryClient)
  // "PO-0007 issued" or "Sent to Aisha Bello for approval".
  toast.success(out.notice)
}

/**
 * **Issue PO** or **Send for approval** on a saved draft (the PO page's, and Send again after a
 * rejection). With a rule, the shared *Send for approval* sheet asks **Why?** first. Money waits
 * for the server; a refusal stays in the sheet (or a toast) and nothing changes.
 */
export function usePoSend(po: PoDetail) {
  const queryClient = useQueryClient()
  const preview = useQuery({
    ...poPreviewQuery({ type: 'purchase_order', id: po.id }, po.total),
    enabled: po.status === 'draft' && !po.waiting && po.can.send,
  })
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const needed = preview.data?.needed === true

  async function send(reason?: string) {
    setError(null)
    if (!connection.isOnline()) {
      if (reason === undefined) toast.error(OFFLINE_SAVE_ERROR)
      else setError(new Error(OFFLINE_SAVE_ERROR))
      return
    }
    setPending(true)
    try {
      const out = await client.projects.po.send({
        id: po.id,
        expectedVersion: po.version,
        ...(reason && { reason }),
      })
      afterSend(queryClient, out)
      setAsking(false)
    } catch (caught) {
      // A rule appeared since the preview: ask why, then send.
      if (reason === undefined && errorReason(caught) === 'reason_required') {
        void preview.refetch()
        setAsking(true)
      } else if (reason === undefined) toastApiError(caught)
      else setError(caught)
      void queryClient.invalidateQueries({ queryKey: poQuery(po.id).queryKey })
    } finally {
      setPending(false)
    }
  }

  return {
    preview: preview.data,
    /** Still asking who approves: the button waits rather than guess its words. */
    checking: preview.isLoading,
    needed,
    pending,
    error,
    asking,
    /** The button: with a rule the sheet opens, else it's issued at once. */
    start: () => (needed ? setAsking(true) : void send()),
    send: (reason: string) => void send(reason),
    stopAsking: () => {
      setAsking(false)
      setError(null)
    },
  }
}
