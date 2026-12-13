import { useState } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { canShareFiles, followLink, shareLinkedPdf } from '@/lib/pdf-share'

type Busy = { kind: 'download' | 'share' | 'email'; version: number } | null

/** "The letter wasn't emailed. Share it or try again." and friends (spec *UI copy*). */
const EMAIL_FAILED = "The letter wasn't emailed. Share it or try again."

/**
 * The letter of offer off the server (decision 0037): **Download PDF** follows a 5-minute link,
 * **Share** hands the file to the phone's share sheet, **Email again** sends the current letter to
 * the buyer only. Each shows its own pending state; a failure says what to do.
 */
export function useLetterActions(subscriptionId: string, title: string) {
  const [busy, setBusy] = useState<Busy>(null)
  const run = async (next: NonNullable<Busy>, job: () => Promise<void>) => {
    if (busy) return
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
      return
    }
    setBusy(next)
    try {
      await job()
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    } finally {
      setBusy(null)
    }
  }
  return {
    busy,
    download: (version: number) =>
      run({ kind: 'download', version }, async () => {
        const link = await client.sales.subscriptions.letterLink({ id: subscriptionId, version })
        followLink(link.url)
      }),
    /**
     * For the buyer: the phone's share sheet, or on a computer the file downloads with a toast
     * saying so (UI review: the button must answer). The server refuses a letter with the
     * placeholder terms.
     */
    share: (version: number) =>
      run({ kind: 'share', version }, async () => {
        const link = await client.sales.subscriptions.letterLink({
          id: subscriptionId,
          version,
          share: true,
        })
        if (canShareFiles()) {
          await shareLinkedPdf(link, title)
          return
        }
        followLink(link.url)
        toast.success(
          `${link.fileName} downloaded. Send it to the buyer from your downloads.`,
          SALES_TOAST,
        )
      }),
    email: (version: number, to: string) =>
      run({ kind: 'email', version }, async () => {
        try {
          const out = await client.sales.subscriptions.emailLetter({ id: subscriptionId })
          if (out.emailed) toast.success(`Letter emailed to ${to}`, SALES_TOAST)
          else toast.error(EMAIL_FAILED, SALES_TOAST)
        } catch (error) {
          if (errorReason(error) === 'no_email') {
            toast.error(apiErrorMessage(error), SALES_TOAST)
            return
          }
          throw error
        }
      }),
  }
}
