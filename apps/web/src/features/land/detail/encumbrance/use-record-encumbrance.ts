import { useQueryClient } from '@tanstack/react-query'
import type { Encumbrance, RecordEncumbranceInput, UpdateEncumbranceInput } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { recordedToast, updatedToast } from '../../encumbrance-words'
import { refreshParcel } from '../../parcels-queries'
import { catchUpParcel, isBehind, stillOpen, toastRefusal } from './catch-up'

/** Refusals that belong on a field; the rest go above the buttons. */
export type EncumbranceRefusal = {
  field: 'servedOn' | 'nextOn' | 'evidence'
  message: string
} | null

export function fieldRefusal(error: unknown): EncumbranceRefusal {
  if (!(error instanceof Error)) return null
  const reason = errorReason(error)
  if (reason === 'future_date') return { field: 'servedOn', message: error.message }
  if (reason === 'next_on_out_of_range') return { field: 'nextOn', message: error.message }
  if (reason === 'file_unavailable') return { field: 'evidence', message: error.message }
  return null
}

function useSaveState() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [refusal, setRefusal] = useState<EncumbranceRefusal>(null)
  /** Runs a save; what was typed (and the file) stays on any refusal. */
  async function run(
    call: () => Promise<void>,
    onError?: (caught: unknown) => Promise<boolean | undefined>,
  ) {
    setError(null)
    setRefusal(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      await call()
    } catch (caught) {
      // The page was behind and the sheet has nothing left to do: it closed with a toast.
      if ((await onError?.(caught)) === false) return
      const onField = fieldRefusal(caught)
      if (onField) setRefusal(onField)
      else setError(caught)
    } finally {
      setPending(false)
    }
  }
  return { pending, error, refusal, run, clearRefusal: () => setRefusal(null) }
}

/**
 * Record: blocks sales in the same transaction (a blocking type), then the parcel shows it. When
 * the parcel or its company was archived meanwhile, the page catches up and the sheet closes.
 */
export function useRecordEncumbrance(parcelId: string, onSaved: () => void) {
  const queryClient = useQueryClient()
  const state = useSaveState()
  async function catchUp(caught: unknown) {
    if (!isBehind(caught)) return
    const latest = await catchUpParcel(queryClient, parcelId)
    if (stillOpen(latest, null, () => true)) return
    toastRefusal(caught)
    onSaved()
    return false
  }
  const record = (input: RecordEncumbranceInput) =>
    state.run(async () => {
      const saved = await client.land.encumbrances.record(input)
      refreshParcel(queryClient, saved)
      toast.success(recordedToast(input.type, input.blocksSales))
      onSaved()
    }, catchUp)
  return { ...state, record }
}

/**
 * Save changes to the details. When someone else saved first (CONFLICT `stale`, naming them), the
 * latest is fetched so the next Save is checked against it; what was typed stays. When it was
 * cleared or archived meanwhile, the sheet closes; a clearing request locks it.
 */
export function useUpdateEncumbrance(parcelId: string, enc: Encumbrance, onSaved: () => void) {
  const queryClient = useQueryClient()
  const state = useSaveState()
  const [expectedVersion, setExpectedVersion] = useState(enc.version)

  async function catchUp(caught: unknown) {
    if (!isBehind(caught)) return
    const latest = await catchUpParcel(queryClient, parcelId)
    const fresh = latest?.encumbrances.find((e) => e.id === enc.id)
    if (fresh) setExpectedVersion(fresh.version)
    if (stillOpen(latest, enc.id, (e) => e.status === 'active')) return
    toastRefusal(caught)
    onSaved()
    return false
  }

  const update = (input: Omit<UpdateEncumbranceInput, 'expectedVersion'>) =>
    state.run(async () => {
      const saved = await client.land.encumbrances.update({ ...input, expectedVersion })
      refreshParcel(queryClient, saved)
      toast.success(updatedToast(enc.type))
      onSaved()
    }, catchUp)
  return { ...state, expectedVersion, update }
}
