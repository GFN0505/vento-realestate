import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import {
  type AcceptApplicationOutput,
  type ApplicationDetail,
  type ApplicationMatch,
  duplicateOverride,
} from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client, orpc } from '@/lib/orpc'
import { invalidateBuyers } from '../../buyers/buyers-queries'
import { SALES_TOAST } from '../../sales-toast'
import { invalidateApplications } from '../applications-queries'
import { acceptedToast, newBuyerAllowed } from './review-words'

/** A refusal said beside the buttons, with the contact it names (Use them, or Open them). */
export type Refusal = {
  message: string
  /** `id_number_taken`: Use them; `id_differs`: Open them. */
  contact: { id: string; name: string; offer: 'use' | 'open' } | null
  /** Someone decided it a moment ago, or the page is behind: Refresh. */
  refresh: boolean
}

function refusalOf(error: unknown): Refusal {
  const reason = errorReason(error)
  const data = error instanceof ORPCError ? (error.data as { contact?: unknown }) : undefined
  const named = data?.contact as { id: string; name: string } | undefined
  const offer = reason === 'id_number_taken' ? 'use' : reason === 'id_differs' ? 'open' : null
  return {
    message: apiErrorMessage(error),
    contact: named && offer ? { ...named, offer } : null,
    refresh: reason === 'stale' || reason === 'not_submitted',
  }
}

/**
 * **Accept** and **Use {name}** (Sales create and Compliance edit). With matches the applicant
 * may already be someone: Accept asks why first (**Accept anyway**), then sends the reason; a
 * match the server finds that the page didn't show brings the panel back. A refusal stays on the
 * page with what to do next. Nothing typed is lost.
 */
export function useAccept(a: ApplicationDetail, onDone: (done: AcceptApplicationOutput) => void) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [using, setUsing] = useState<string | null>(null)
  const [overriding, setOverriding] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string>()
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const busy = pending || using !== null

  const askWhy = () => {
    setOverriding(true)
    // After the box renders.
    setTimeout(() => reasonRef.current?.focus(), 0)
  }

  async function send(as: Parameters<typeof client.sales.applications.accept>[0]['as']) {
    setRefusal(null)
    if (!connection.isOnline()) {
      setRefusal({ message: OFFLINE_SAVE_ERROR, contact: null, refresh: false })
      return
    }
    try {
      const done = await client.sales.applications.accept({
        id: a.id,
        expectedVersion: a.version,
        as,
      })
      toast.success(acceptedToast(done.name), SALES_TOAST)
      onDone(done)
      invalidateApplications(queryClient)
      invalidateBuyers(queryClient)
    } catch (error) {
      if (isHandledElsewhere(error)) return
      if (errorReason(error) === 'possible_duplicate') {
        // Someone matching was added meanwhile: the panel reads them; then Accept anyway asks why.
        void queryClient.invalidateQueries({ queryKey: orpc.sales.applications.get.key() })
        askWhy()
        return
      }
      setRefusal(refusalOf(error))
    }
  }

  async function accept(matches: readonly ApplicationMatch[]) {
    if (busy) return
    let override: { reason: string; contactIds: string[] } | undefined
    if (matches.length > 0) {
      if (!newBuyerAllowed(matches)) return
      if (!overriding) return askWhy()
      const checked = duplicateOverride.shape.reason.safeParse(reason)
      if (!checked.success) {
        setReasonError(checked.error.issues[0]?.message)
        return reasonRef.current?.focus()
      }
      setReasonError(undefined)
      override = {
        reason: checked.data,
        contactIds: matches.flatMap((m) => (m.id ? [m.id] : [])),
      }
    }
    setPending(true)
    try {
      await send({ mode: 'new', duplicateOverride: override })
    } finally {
      setPending(false)
    }
  }

  async function use(contact: { id: string }) {
    if (busy) return
    setUsing(contact.id)
    try {
      await send({ mode: 'existing', contactId: contact.id })
    } finally {
      setUsing(null)
    }
  }

  return {
    pending,
    using,
    busy,
    overriding,
    setOverriding: (on: boolean) => {
      setOverriding(on)
      if (!on) setReasonError(undefined)
    },
    reason,
    setReason: (v: string) => {
      setReason(v)
      setReasonError(undefined)
    },
    reasonError,
    reasonRef,
    refusal,
    clearRefusal: () => setRefusal(null),
    accept,
    use,
  }
}
