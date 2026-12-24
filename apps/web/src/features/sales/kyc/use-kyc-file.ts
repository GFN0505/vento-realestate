import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'

/**
 * Downloads a KYC file through a fresh 5-minute link (decision 0025, audited by the server), never
 * kept. The server signs KYC files as attachments only (security review M2: files from outside,
 * not yet malware-scanned), so the link is followed in place: the browser saves the file and the
 * page stays. A new tab would be left blank.
 */
export function useKycFile(contactId: string) {
  const [opening, setOpening] = useState<string | null>(null)
  async function view(fileId: string) {
    if (!connection.isOnline()) return void toast.error("You're offline. Connect to open the file.")
    setOpening(fileId)
    try {
      const { url } = await client.sales.kyc.fileLink({ contactId, fileId })
      window.location.assign(url)
    } catch {
      toast.error("The file couldn't open. Try again.")
    } finally {
      setOpening(null)
    }
  }
  return { opening, view }
}
