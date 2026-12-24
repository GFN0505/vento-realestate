import type { QueryClient } from '@tanstack/react-query'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { invalidateRates } from './rates-queries'

/*
 * Archive and restore a material, withdraw and restore a rate. Each pair is idempotent on the
 * server, so Undo is simply the other one (design-system: undo over confirm).
 */

const UNDO_MS = 8000

async function write<T>(queryClient: QueryClient, call: () => Promise<T>): Promise<T | null> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR)
    return null
  }
  try {
    return await call()
  } catch (error) {
    toastApiError(error)
    return null
  } finally {
    invalidateRates(queryClient)
  }
}

export async function restoreMaterial(queryClient: QueryClient, id: string): Promise<boolean> {
  const done = await write(queryClient, () => client.projects.materials.restore({ id }))
  if (done) toast.success(`${done.name} restored`)
  return done !== null
}

/** "Cement 42.5R archived · Undo". */
export async function archiveMaterial(queryClient: QueryClient, id: string): Promise<boolean> {
  const done = await write(queryClient, () => client.projects.materials.archive({ id }))
  if (done) {
    toast.success(`${done.name} archived`, {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restoreMaterial(queryClient, id) },
    })
  }
  return done !== null
}

export async function restoreRate(queryClient: QueryClient, id: string): Promise<boolean> {
  const done = await write(queryClient, () => client.projects.rates.restore({ id }))
  if (done) toast.success('Rate restored')
  return done !== null
}

/** "Rate withdrawn · Undo". The reason stays in the history. */
export async function withdrawRate(
  queryClient: QueryClient,
  id: string,
  reason: string,
): Promise<boolean> {
  const done = await write(queryClient, () => client.projects.rates.withdraw({ id, reason }))
  if (done) {
    toast.success('Rate withdrawn', {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restoreRate(queryClient, id) },
    })
  }
  return done !== null
}
