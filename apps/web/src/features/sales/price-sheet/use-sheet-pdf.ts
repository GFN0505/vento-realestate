import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useState } from 'react'
import { toast } from 'sonner'
import { asPdfFile, downloadFile, shareFile } from '@/lib/pdf-share'
import { SALES_TOAST } from '../sales-toast'

type Kind = 'download' | 'share'

/**
 * A price sheet PDF: drawn by the server on request (never stored), then saved or handed to the
 * phone's share sheet. One at a time; a failure says so and the sheet stays as it was.
 */
export function useSheetPdf(make: () => Promise<Blob>, fileName: string, title: string) {
  const [busy, setBusy] = useState<Kind | null>(null)
  async function run(kind: Kind) {
    if (busy) return
    setBusy(kind)
    try {
      const file = asPdfFile(await make(), fileName)
      if (kind === 'download') downloadFile(file, file.name)
      else await shareFile(file, title)
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    } finally {
      setBusy(null)
    }
  }
  return { busy, download: () => void run('download'), share: () => void run('share') }
}
