import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { invalidateBuyers } from '@/features/sales/buyers/buyers-queries'
import { client } from '@/lib/orpc'

const UNDO_MS = 8_000

type Buyer = { id: string; name: string }

async function restore(queryClient: QueryClient, buyer: Buyer) {
  if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
  try {
    await client.sales.buyers.restore({ id: buyer.id })
    invalidateBuyers(queryClient)
    toast.success(`${buyer.name} restored as a buyer`)
  } catch (error) {
    toastApiError(error)
  }
}

/**
 * Archive is reversible, so it runs at once (undo over confirm): "Chidi Eze archived as a buyer ·
 * Undo". The contact, its other roles and its KYC record stay.
 */
async function archive(queryClient: QueryClient, buyer: Buyer) {
  if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
  try {
    await client.sales.buyers.archive({ id: buyer.id })
    invalidateBuyers(queryClient)
    toast.success(`${buyer.name} archived as a buyer`, {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restore(queryClient, buyer) },
    })
  } catch (error) {
    toastApiError(error)
  }
}

/** Archive and restore the buyer role, from the profile's header and its Undo toast. */
export function useBuyerActions(buyer: Buyer) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<'archive' | 'restore' | null>(null)
  const run = (key: 'archive' | 'restore', job: () => Promise<void>) => async () => {
    setBusy(key)
    try {
      await job()
    } finally {
      setBusy(null)
    }
  }
  return {
    busy,
    archive: run('archive', () => archive(queryClient, buyer)),
    restore: run('restore', () => restore(queryClient, buyer)),
  }
}
