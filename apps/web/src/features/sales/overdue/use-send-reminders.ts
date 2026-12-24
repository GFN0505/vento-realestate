import { useQuery, useQueryClient } from '@tanstack/react-query'
import { inQuietHours, type ReminderPreviewItem } from '@vento/shared'
import {
  apiErrorMessage,
  errorReason,
  isHandledElsewhere,
  OFFLINE_SAVE_ERROR,
} from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateChase } from './overdue-queries'
import { sentToast } from './reminder-words'

/** Which page's procedures send: Sales' (Sales edit) or Finance's (Finance create, Q1). */
export type RemindersVia = 'sales' | 'finance'

/**
 * Send reminder's preview and send, through Sales' or Finance's procedures (the same payments
 * service behind both, so the once-a-day rule and quiet hours are shared). One request key for as long as the sheet is open, so a
 * double tap or a retry after a dropped connection sends nothing twice (the server answers the
 * same key with its first answer). Quiet hours in Lagos are a notice, not an error; other
 * refusals stay in the sheet.
 */
export function useSendReminders(
  subscriptionIds: readonly string[],
  onSent: () => void,
  via: RemindersVia = 'sales',
) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // Lagos quiet hours said up front, by the shared rule as the sheet opens; the server stays the
  // authority, and its own quiet_hours answer turns this on too.
  const [quiet, setQuiet] = useState(() => inQuietHours())
  const options = {
    input: { subscriptionIds: [...subscriptionIds] },
    // Always today's words and skips: a reminder may have gone since the sheet last opened.
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  }
  const preview = useQuery(
    via === 'finance'
      ? orpc.finance.reminders.preview.queryOptions(options)
      : orpc.sales.reminders.preview.queryOptions(options),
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
      const reminders = via === 'finance' ? client.finance.reminders : client.sales.reminders
      const out = await reminders.send({ subscriptionIds: [...subscriptionIds], requestKey })
      // Both pages that list who owes: a reminder shows on either.
      invalidateChase(queryClient)
      void queryClient.invalidateQueries({ queryKey: orpc.finance.owed.key() })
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
