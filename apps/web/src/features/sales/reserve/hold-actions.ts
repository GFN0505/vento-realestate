import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { CreateReservationInput, ReservationView } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateSales } from '../units/units-queries'

const UNDO_MS = 8_000

const offline = () => {
  if (connection.isOnline()) return false
  toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
  return true
}

async function release(
  q: QueryClient,
  r: Pick<ReservationView, 'id' | 'unit' | 'buyer'>,
  undo: boolean,
) {
  if (offline()) return false
  try {
    await client.sales.reservations.release({ id: r.id })
    invalidateSales(q)
    toast.success(`${r.unit.number} released`, {
      ...SALES_TOAST,
      duration: UNDO_MS,
      ...(undo && { action: { label: 'Undo', onClick: () => void undoRelease(q, r) } }),
    })
    return true
  } catch (error) {
    toastApiErrorAt(error, SALES_TOAST)
    return false
  }
}

async function undoRelease(q: QueryClient, r: Pick<ReservationView, 'id' | 'unit' | 'buyer'>) {
  if (offline()) return
  try {
    await client.sales.reservations.undoRelease({ id: r.id })
    invalidateSales(q)
    toast.success(`${r.unit.number} is reserved for ${r.buyer.name} again`, SALES_TOAST)
  } catch (error) {
    toastApiErrorAt(error, SALES_TOAST)
  }
}

/**
 * Reserve, Extend and Release (spec *Reserve a unit*). Reserving and releasing run at once with
 * Undo (undo over confirm): Undo after reserving releases it, after releasing puts the hold back.
 */
export function useHoldActions() {
  const q = useQueryClient()
  const [busy, setBusy] = useState<'reserve' | 'extend' | 'release' | null>(null)
  const run = async <T>(what: typeof busy, job: () => Promise<T>) => {
    setBusy(what)
    try {
      return await job()
    } finally {
      setBusy(null)
    }
  }
  return {
    busy,
    /** Throws the API's refusal so the form can show it beside what was typed. */
    reserve: (input: CreateReservationInput) =>
      run('reserve', async () => {
        const r = await client.sales.reservations.create(input)
        invalidateSales(q)
        toast.success(`${r.unit.number} reserved for ${r.buyer.name}`, {
          ...SALES_TOAST,
          duration: UNDO_MS,
          action: { label: 'Undo', onClick: () => void release(q, r, false) },
        })
        return r
      }),
    extend: (r: ReservationView, reason: string) =>
      run('extend', async () => {
        const out = await client.sales.reservations.extend({
          id: r.id,
          expectedVersion: r.version,
          reason,
        })
        invalidateSales(q)
        toast.success(`Hold on ${out.unit.number} extended`, SALES_TOAST)
        return out
      }),
    release: (r: ReservationView) => run('release', () => release(q, r, true)),
  }
}
