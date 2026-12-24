import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { client, orpc } from '@/lib/orpc'
import { followLink } from '@/lib/pdf-share'
import { DOWNLOAD_FAILED } from './contract-words'

/** Every version of a sale's signed contract (Compliance view; removed ones for removers). */
export function contractVersionsQuery(subscriptionId: string) {
  return orpc.sales.contracts.list.queryOptions({
    input: { subscriptionId },
    staleTime: 30_000,
    retry: 1,
  })
}

/**
 * **Download** a contract version: a 5-minute link, always a download (never opened in the
 * browser: the file was signed outside). One at a time, each with its own pending state.
 */
export function useContractDownload() {
  const [busy, setBusy] = useState<string | null>(null)
  async function download(id: string) {
    if (busy) return
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
      return
    }
    setBusy(id)
    try {
      const link = await client.sales.contracts.link({ id })
      followLink(link.url)
    } catch {
      toast.error(DOWNLOAD_FAILED, SALES_TOAST)
    } finally {
      setBusy(null)
    }
  }
  return { busy, download }
}

export type ContractDownload = ReturnType<typeof useContractDownload>
