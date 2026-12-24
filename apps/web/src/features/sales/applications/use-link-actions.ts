import { useQueryClient } from '@tanstack/react-query'
import { APPLICATION_WORDS, type ApplicationRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateApplications } from './applications-queries'
import type { SendOutcome } from './send-sheet-lazy'

/** What Send again and Withdraw need of a link: a list row or the review's application. */
export type LinkRef = Pick<ApplicationRow, 'id' | 'number' | 'status'>

/**
 * A sent link's two actions (Sales create): **Send again** makes a new link with the same details
 * and withdraws the old one, then shows it in the Send sheet; **Withdraw link** stops it at once.
 * One at a time per page; a refusal says why and changes nothing.
 */
export function useLinkActions(onResent: (result: SendOutcome) => void) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)

  async function run(row: LinkRef, job: () => Promise<void>) {
    if (busy) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    setBusy(row.id)
    try {
      await job()
    } catch (error) {
      toastApiErrorAt(error, SALES_TOAST)
    } finally {
      invalidateApplications(queryClient)
      setBusy(null)
    }
  }

  return {
    busy,
    sendAgain: (row: LinkRef) =>
      run(row, async () => {
        const result = await client.sales.applications.resend({ id: row.id })
        toast.success(
          APPLICATION_WORDS.linkReady(
            result.application.applicantName,
            result.application.expiresAt,
          ),
          SALES_TOAST,
        )
        // An open link stops working now; one that had run out already had.
        onResent({ ...result, replaced: row.status === 'sent' ? row.number : null })
      }),
    withdraw: (row: LinkRef) =>
      run(row, async () => {
        await client.sales.applications.withdraw({ id: row.id })
        toast.success(`${row.number} link withdrawn`, SALES_TOAST)
      }),
  }
}
