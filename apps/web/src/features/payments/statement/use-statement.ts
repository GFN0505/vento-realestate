import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { client } from '@/lib/orpc'
import { asPdfFile, downloadFile, shareFile } from '@/lib/pdf-share'

export type StatementBusy = 'download' | 'share' | 'email' | null

/** The send didn't go (the provider failed or skipped it); nothing was counted. */
export const STATEMENT_NOT_EMAILED =
  'The statement wasn’t emailed. Download it and share it instead.'

type Sale = { subscriptionId: string; number: string; buyerName: string }

/**
 * A sale's statement of account (payments slice 4), drawn by the server when asked and never
 * stored: **Download PDF** saves it, **Share** hands it to the phone's share sheet, **Email to
 * buyer** sends it to the buyer only. One at a time; each failure says what to do next (the
 * server's words for "no email" and "already went today").
 */
export function useStatement(sale: Sale) {
  const [busy, setBusy] = useState<StatementBusy>(null)
  const fileName = `Statement of account ${sale.number}.pdf`
  async function run(kind: NonNullable<StatementBusy>, job: () => Promise<void>) {
    if (busy) return
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
      return
    }
    setBusy(kind)
    try {
      await job()
    } catch (error) {
      toastApiErrorAt(error, SALES_TOAST)
    } finally {
      setBusy(null)
    }
  }
  const pdf = async () =>
    asPdfFile(
      await client.finance.statements.pdf({ subscriptionId: sale.subscriptionId }),
      fileName,
    )
  return {
    busy,
    download: () =>
      void run('download', async () => {
        const file = await pdf()
        downloadFile(file, file.name)
      }),
    share: () =>
      void run('share', async () => {
        await shareFile(await pdf(), `Statement of account · ${sale.buyerName}`)
      }),
    /** Resolves once the email has gone or failed (the confirm waits for it). */
    email: () =>
      run('email', async () => {
        const out = await client.finance.statements.email({ subscriptionId: sale.subscriptionId })
        if (out.emailed === 'sent')
          toast.success(`Statement emailed to ${sale.buyerName}`, SALES_TOAST)
        else toast.error(STATEMENT_NOT_EMAILED, SALES_TOAST)
      }),
  }
}
