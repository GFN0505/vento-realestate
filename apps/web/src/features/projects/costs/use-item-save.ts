import { useState } from 'react'
import { errorReason, OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection } from '@/lib/connection'

/** Check the latest found the item gone. */
export const ITEM_GONE = 'This item was removed from the BoQ a moment ago.'

/**
 * One save from the item sheet. Input stays on any refusal. When someone saved first (`stale`,
 * naming who), **Check the latest** reads the item again and hands it to the form, which keeps
 * what this person changed on top.
 */
export function useItemSave() {
  const [pending, setPending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)
  const [refreshed, setRefreshed] = useState(false)

  async function run<T>(call: () => Promise<T>, onSaved: (value: T) => void) {
    setError(null)
    setRefreshed(false)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return
    }
    setPending(true)
    try {
      const value = await call()
      setStale(false)
      onSaved(value)
    } catch (caught) {
      setError(caught)
      setStale(errorReason(caught) === 'stale')
    } finally {
      setPending(false)
    }
  }

  async function checkLatest(read: () => Promise<boolean>) {
    setChecking(true)
    try {
      const found = await read()
      setStale(false)
      setError(found ? null : ITEM_GONE)
      setRefreshed(found)
    } catch (caught) {
      setError(caught)
    } finally {
      setChecking(false)
    }
  }

  return { pending, checking, error, stale, refreshed, run, checkLatest }
}

export type ItemSave = ReturnType<typeof useItemSave>
