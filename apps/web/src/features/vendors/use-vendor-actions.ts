import { ORPCError } from '@orpc/client'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { VendorDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { invalidateVendors, vendorQuery } from './vendors-queries'

const UNDO_MS = 8_000

/** Restore, from the header or an Undo toast. */
async function restore(queryClient: QueryClient, vendor: Pick<VendorDetail, 'id' | 'name'>) {
  if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
  try {
    const saved = await client.projects.vendors.restore({ id: vendor.id })
    queryClient.setQueryData(vendorQuery(vendor.id).queryKey, saved)
    invalidateVendors(queryClient)
    toast.success(`${vendor.name} restored`)
  } catch (error) {
    toastApiError(error)
  }
}

/**
 * Archive is reversible, so it runs at once (undo over confirm) with "… archived · Undo".
 * With open POs the server refuses and its words say what to do.
 */
async function archive(queryClient: QueryClient, vendor: Pick<VendorDetail, 'id' | 'name'>) {
  if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
  try {
    const saved = await client.projects.vendors.archive({ id: vendor.id })
    queryClient.setQueryData(vendorQuery(vendor.id).queryKey, saved)
    invalidateVendors(queryClient)
    toast.success(`${vendor.name} archived`, {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restore(queryClient, vendor) },
    })
  } catch (error) {
    toastApiError(error)
  }
}

type Disposition = 'inline' | 'attachment'

function linkError(error: unknown): string {
  if (!connection.isOnline()) return "You're offline. Connect to open the certificate."
  if (error instanceof ORPCError && (error.code === 'TOO_MANY_REQUESTS' || error.status === 429)) {
    return 'Too many files opened just now. Wait a minute and try again.'
  }
  return "The certificate couldn't open. Try again."
}

/**
 * Archive and restore, and the certificate's 5-minute links (decision 0025): a fresh one each
 * time, never kept. A preview tab opens before the request, as browsers block tabs opened
 * after an await.
 */
export function useVendorActions(vendor: Pick<VendorDetail, 'id' | 'name'>) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)

  async function run(key: string, job: () => Promise<void>) {
    setBusy(key)
    try {
      await job()
    } finally {
      setBusy(null)
    }
  }

  async function certificate(registrationId: string, disposition: Disposition) {
    const tab = disposition === 'inline' ? window.open('', '_blank') : null
    // The storage page must not reach back into this one.
    if (tab) tab.opener = null
    if (!connection.isOnline()) {
      tab?.close()
      return void toast.error(linkError(null))
    }
    await run(`${registrationId}:${disposition}`, async () => {
      try {
        const { url } = await client.projects.vendors.certificateLink({
          registrationId,
          disposition,
        })
        if (tab) tab.location.replace(url)
        else window.location.assign(url)
      } catch (error) {
        tab?.close()
        toast.error(linkError(error))
      }
    })
  }

  return {
    /** "archive", "restore" or "registrationId:disposition" while it runs. */
    busy,
    archive: () => run('archive', () => archive(queryClient, vendor)),
    restore: () => run('restore', () => restore(queryClient, vendor)),
    view: (registrationId: string) => certificate(registrationId, 'inline'),
    download: (registrationId: string) => certificate(registrationId, 'attachment'),
  }
}
