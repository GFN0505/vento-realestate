// What a running send is doing right now, for the queue sheet ("Sending photo 2 of 3",
// "Upload paused…"). In memory only: after a reload nothing is being sent.

export type SendProgress = {
  photo?: number
  of?: number
  saving?: boolean
  /** The upload is waiting for the connection to come back. */
  paused?: boolean
}

const progress = new Map<string, SendProgress>()
const listeners = new Set<() => void>()
let version = 0

export function setProgress(clientId: string, next: SendProgress | null) {
  if (next === null) progress.delete(clientId)
  else progress.set(clientId, { ...progress.get(clientId), ...next })
  version++
  for (const listener of listeners) listener()
}

export function progressOf(clientId: string): SendProgress | undefined {
  return progress.get(clientId)
}

export const progressStore = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  version: () => version,
}
