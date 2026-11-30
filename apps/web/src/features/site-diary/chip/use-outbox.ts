import { useEffect, useState, useSyncExternalStore } from 'react'
import { listEntries, onOutboxChange } from '../outbox/outbox'
import { progressStore } from '../outbox/progress'
import type { OutboxEntry, Owner } from '../outbox/types'

/** This person's outbox, kept current across tabs; null until first read. */
export function useOutbox(owner: Owner | null): OutboxEntry[] | null {
  const [entries, setEntries] = useState<OutboxEntry[] | null>(null)
  const userId = owner?.userId
  const organizationId = owner?.organizationId
  useEffect(() => {
    if (!userId || !organizationId) return
    let live = true
    const read = () =>
      void listEntries({ userId, organizationId })
        .then((list) => live && setEntries(list))
        .catch(() => live && setEntries([]))
    read()
    const off = onOutboxChange(read)
    return () => {
      live = false
      off()
    }
  }, [userId, organizationId])
  return entries
}

/** Re-renders when a send moves on ("Sending photo 2 of 3"). */
export function useSendProgress(): number {
  return useSyncExternalStore(progressStore.subscribe, progressStore.version, () => 0)
}
