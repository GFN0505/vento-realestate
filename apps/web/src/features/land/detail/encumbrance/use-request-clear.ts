import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { Encumbrance, RequestClearInput } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { toastPendingRequest } from '@/features/approvals/approval-errors'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { client } from '@/lib/orpc'
import { refreshParcel } from '../../parcels-queries'
import { catchUpParcel, isBehind, stillOpen, toastRefusal } from './catch-up'

/** Refusals that belong on the Clear sheet's fields rather than the send sheet. */
export type ClearRefusal = { field: 'clearedOn' | 'evidence'; message: string } | null

export function clearRefusal(error: unknown): ClearRefusal {
  if (!(error instanceof Error)) return null
  const reason = errorReason(error)
  if (reason === 'future_date' || reason === 'cleared_before_served') {
    return { field: 'clearedOn', message: error.message }
  }
  if (reason === 'file_unavailable') return { field: 'evidence', message: error.message }
  return null
}

/**
 * Who approves clearing this one (`approvals.preview`, which finds the company from the record),
 * and **Send for approval**. Nothing unblocks until the last approval; the toast is the engine's
 * notice ("Sent to Aisha Bello for approval"). What was typed stays on any refusal, unless
 * someone asked, cleared or archived first: then the page catches up and the sheet closes with
 * the reason in a toast ("There's already a request waiting for this." with **Open it**).
 */
export function useRequestClear(parcelId: string, enc: Encumbrance, onDone: () => void) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const options = approvalPreviewQuery('land.encumbrance.clear', {
    type: 'encumbrance',
    id: enc.id,
  })
  const preview = useQuery(options)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [refusal, setRefusal] = useState<ClearRefusal>(null)
  const [expectedVersion, setExpectedVersion] = useState(enc.version)
  const data = preview.data?.needed ? preview.data : null

  /** True when the sheet still has work to do; else it closed with the reason in a toast. */
  async function catchUp(caught: unknown): Promise<boolean> {
    if (!isBehind(caught)) return true
    const latest = await catchUpParcel(queryClient, parcelId)
    const fresh = latest?.encumbrances.find((e) => e.id === enc.id)
    if (fresh) setExpectedVersion(fresh.version)
    const open =
      errorReason(caught) !== 'approval_pending' &&
      stillOpen(latest, enc.id, (e) => e.status === 'active' && e.pendingClear === null)
    if (open) return true
    const openRequest = (id: string) => void navigate({ to: '/approvals', search: { id } })
    if (!toastPendingRequest(caught, openRequest)) toastRefusal(caught)
    onDone()
    return false
  }

  async function send(input: Omit<RequestClearInput, 'id' | 'expectedVersion'>) {
    setError(null)
    setRefusal(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const sent = await client.land.encumbrances.requestClear({
        ...input,
        id: enc.id,
        expectedVersion,
      })
      refreshParcel(queryClient, sent.parcel)
      refreshApprovals(queryClient)
      void queryClient.invalidateQueries({ queryKey: options.queryKey })
      toast.success(sent.notice)
      onDone()
    } catch (caught) {
      // Someone asked first, or the rule changed: the preview catches up.
      void queryClient.invalidateQueries({ queryKey: options.queryKey })
      if (!(await catchUp(caught))) return
      const onField = clearRefusal(caught)
      if (onField) setRefusal(onField)
      else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return {
    preview,
    chain: data?.chain ?? null,
    /** No rule, or nobody else can approve: said above the buttons, and sending is off. */
    blocked: data?.blocked ?? null,
    pending,
    error,
    refusal,
    send,
    clearError: () => {
      setError(null)
      setRefusal(null)
    },
  }
}
