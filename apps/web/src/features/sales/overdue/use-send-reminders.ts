import { useQuery, useQueryClient } from '@tanstack/react-query'
import { inQuietHours, type ReminderPreviewItem } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  apiErrorMessage,
  errorReason,
  isHandledElsewhere,
  OFFLINE_SAVE_ERROR,
} from '@/lib/api-errors'
import { connection } from '@/lib/connection'
import { client, orpc } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateChase } from './overdue-queries'
import { sentToast } from './reminder-words'

/**
 * Send reminder's preview and send. One request key for as long as the sheet is open, so a
 * double tap or a retry after a dropped connection sends nothing twice (the server answers the
 * same key with its first answer). Quiet hours in Lagos are a notice, not an error; other
 * refusals stay in the sheet.
 */
export function useSendReminders(subscriptionIds: readonly string[], onSent: () => void) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // Lagos quiet hours said up front, by the shared rule as the sheet opens; the server stays the
  // authority, and its own quiet_hours answer turns this on too.
  const [quiet, setQuiet] = useState(() => inQuietHours())
  const preview = useQuery(
    orpc.sales.reminders.preview.queryOptions({
      input: { subscriptionIds: [...subscriptionIds] },
      // Always today's words and skips: a reminder may have gone since the sheet last opened.
      staleTime: 0,
      gcTime: 0,
      retry: 1,
    }),
  )
  const items: readonly ReminderPreviewItem[] = preview.data?.items ?? []
  const sendable = items.filter((i) => i.skip === null)

  async function send() {
    if (pending || quiet || sendable.length === 0) return
    if (!connection.isOnline()) {
      setRefusal(OFFLINE_SAVE_ERROR)
      return
    }
    setPending(true)
    setRefusal(null)
    try {
      const out = await client.sales.reminders.send({
        subscriptionIds: [...subscriptionIds],
        requestKey,
      })
      invalidateChase(queryClient)
      const said = sentToast(out, sendable)
      if (said.ok) toast.success(said.text, SALES_TOAST)
      else toast.error(said.text, SALES_TOAST)
      onSent()
    } catch (error) {
      if (errorReason(error) === 'quiet_hours') setQuiet(true)
      else if (!isHandledElsewhere(error)) setRefusal(apiErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return { preview, items, sendable, pending, refusal, quiet, send }
}
