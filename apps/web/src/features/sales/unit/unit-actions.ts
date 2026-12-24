import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateSales } from '../units/units-queries'

const UNDO_MS = 8_000

type Unit = { id: string; number: string }

async function restore(queryClient: QueryClient, unit: Unit): Promise<boolean> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    return false
  }
  try {
    await client.sales.units.restore({ id: unit.id })
    invalidateSales(queryClient)
    toast.success(`${unit.number} restored`, SALES_TOAST)
    return true
  } catch (error) {
    toastApiErrorAt(error, SALES_TOAST)
    return false
  }
}

/** Archive runs at once with Undo (undo over confirm): only unsold units, the server checks. */
async function archive(queryClient: QueryClient, unit: Unit): Promise<boolean> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    return false
  }
  try {
    await client.sales.units.archive({ id: unit.id })
    invalidateSales(queryClient)
    toast.success(`${unit.number} archived`, {
      ...SALES_TOAST,
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restore(queryClient, unit) },
    })
    return true
  } catch (error) {
    toastApiErrorAt(error, SALES_TOAST)
    return false
  }
}

/** Archive and restore for the unit sheet and the unit's page. */
export function useArchiveUnit(unit: Unit) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = async (job: () => Promise<boolean>) => {
    setBusy(true)
    try {
      return await job()
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    archive: () => run(() => archive(queryClient, unit)),
    restore: () => run(() => restore(queryClient, unit)),
  }
}
