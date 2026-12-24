import { useQueryClient } from '@tanstack/react-query'
import type { BoundaryInput, ParcelBoundary, ParcelDetail } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { catchUpParcel, stillOpen, toastRefusal } from '../detail/encumbrance/catch-up'
import { boundaryQuery, invalidateBoundary } from '../parcels-queries'
import { BOUNDARY_COPY, savedOverlapNote } from './boundary-words'

/**
 * Save and remove a boundary against the version its draft was made from (the sheet fetches it
 * on opening; `parcel.boundaryVersion` only when there was none).
 * When someone else set or removed it first (CONFLICT `stale`, naming them), the latest is
 * fetched so the next Save is checked against it; what was typed stays. When the parcel or its
 * company was archived meanwhile, the page catches up and the sheet closes with a toast.
 */
export function useSaveBoundary(
  parcel: ParcelDetail,
  /** The boundary the draft was made from: its version is the one the draft was checked against. */
  boundary: ParcelBoundary | null,
  onDone: () => void,
) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // The same snapshot as the draft. The parcel's own boundaryVersion may be from another moment
  // (a cached page), and pairing it with an older draft would overwrite someone's change.
  const [expectedVersion, setExpectedVersion] = useState(
    boundary?.version ?? parcel.boundaryVersion,
  )

  async function catchUp(caught: unknown): Promise<boolean> {
    const reason = errorReason(caught)
    if (reason !== 'stale' && reason !== 'parcel_archived' && reason !== 'entity_archived') {
      return true
    }
    const latest = await catchUpParcel(queryClient, parcel.id)
    if (latest) setExpectedVersion(latest.boundaryVersion)
    void queryClient.invalidateQueries({ queryKey: boundaryQuery(parcel.id).queryKey })
    if (stillOpen(latest, null, () => true)) return true
    toastRefusal(caught)
    onDone()
    return false
  }

  async function run(call: () => Promise<void>) {
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      await call()
    } catch (caught) {
      if (await catchUp(caught)) setError(caught)
    } finally {
      setPending(false)
    }
  }

  return {
    pending,
    error,
    save: (boundary: BoundaryInput) =>
      run(async () => {
        const saved = await client.land.boundaries.set({
          parcelId: parcel.id,
          expectedVersion,
          boundary,
        })
        queryClient.setQueryData(boundaryQuery(parcel.id).queryKey, saved)
        invalidateBoundary(queryClient, parcel.id)
        const note = savedOverlapNote(saved)
        toast.success(BOUNDARY_COPY.saved, note ? { description: note } : undefined)
        onDone()
      }),
    remove: () =>
      run(async () => {
        await client.land.boundaries.remove({ parcelId: parcel.id, expectedVersion })
        queryClient.setQueryData(boundaryQuery(parcel.id).queryKey, null)
        invalidateBoundary(queryClient, parcel.id)
        toast.success(BOUNDARY_COPY.removed)
        onDone()
      }),
  }
}

export type SaveBoundary = ReturnType<typeof useSaveBoundary>
