import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { canShareFiles, followLink, type PdfLink, shareLinkedPdf } from '@/lib/pdf-share'

type Kind = 'download' | 'share' | 'email'
type Busy = { kind: Kind; id: string } | null

/** "The receipt wasn't emailed. Share it or try again." (spec *UI copy*). */
export const RECEIPT_EMAIL_FAILED = "The receipt wasn't emailed. Share it or try again."

type Source = {
  /** The 5-minute link: Finance's own, or Sales' through the subscription. */
  link: (id: string) => Promise<PdfLink>
  /** Emails the PDF to the buyer only (Finance view). */
  email?: (id: string) => Promise<{ emailed: boolean }>
}

/**
 * A receipt's PDF off the server (decision 0037): **Download PDF** follows a 5-minute link,
 * **Share** hands the file to the phone's share sheet (a download with a toast on computers),
 * **Email receipt** sends it to the buyer again. Each shows its own pending state.
 */
export function useReceiptPdf(source: Source) {
  const [busy, setBusy] = useState<Busy>(null)
  const run = async (next: NonNullable<Busy>, job: () => Promise<void>) => {
    if (busy) return
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR)
      return
    }
    setBusy(next)
    try {
      await job()
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(null)
    }
  }
  return {
    busy,
    pending: (kind: Kind, id: string) => busy?.kind === kind && busy.id === id,
    download: (id: string) =>
      run({ kind: 'download', id }, async () => followLink((await source.link(id)).url)),
    share: (id: string, title: string) =>
      run({ kind: 'share', id }, async () => {
        const link = await source.link(id)
        if (canShareFiles()) return shareLinkedPdf(link, title)
        followLink(link.url)
        toast.success(`${link.fileName} downloaded. Send it to the buyer from your downloads.`)
      }),
    email: (id: string, to: string) =>
      run({ kind: 'email', id }, async () => {
        if (!source.email) return
        try {
          const out = await source.email(id)
          if (out.emailed) toast.success(`Receipt emailed to ${to}`)
          else toast.error(RECEIPT_EMAIL_FAILED)
        } catch (error) {
          if (errorReason(error) === 'no_email') return void toast.error(apiErrorMessage(error))
          throw error
        }
      }),
  }
}
