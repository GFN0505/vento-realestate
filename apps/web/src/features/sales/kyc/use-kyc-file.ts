import { useState } from 'react'
import { toast } from 'sonner'
import { connection } from '@/lib/connection'
import { client } from '@/lib/orpc'

/**
 * Opens a KYC file through a fresh 5-minute link (decision 0025, audited by the server), never
 * kept. The tab opens before the request: browsers block a tab opened after an await.
 */
export function useKycFile(contactId: string) {
  const [opening, setOpening] = useState<string | null>(null)
  async function view(fileId: string) {
    if (!connection.isOnline()) return void toast.error("You're offline. Connect to open the file.")
    const tab = window.open('', '_blank')
    // The storage page must not reach back into this one.
    if (tab) tab.opener = null
    setOpening(fileId)
    try {
      const { url } = await client.sales.kyc.fileLink({ contactId, fileId })
      if (tab) tab.location.replace(url)
      else window.location.assign(url)
    } catch {
      tab?.close()
      toast.error("The file couldn't open. Try again.")
    } finally {
      setOpening(null)
    }
  }
  return { opening, view }
}
