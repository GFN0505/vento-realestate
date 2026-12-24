import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { asPdfFile, downloadFile } from '@/lib/pdf-share'
import { SALES_TOAST } from '../sales-toast'

/**
 * **Print form**: the project's company's blank application form, drawn by the server now (no
 * link, no personal data) and saved, ready to print for a walk-in. One at a time; a failure says
 * so and the sheet stays as it was.
 */
export function usePrintForm() {
  const [busy, setBusy] = useState(false)
  async function print(projectId: string, projectName: string) {
    if (busy) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    setBusy(true)
    try {
      const file = asPdfFile(
        await client.sales.applications.blankPdf({ projectId }),
        `${projectName} application form.pdf`,
      )
      downloadFile(file, file.name)
      toast.success('Blank form downloaded', SALES_TOAST)
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    } finally {
      setBusy(false)
    }
  }
  return { busy, print }
}
