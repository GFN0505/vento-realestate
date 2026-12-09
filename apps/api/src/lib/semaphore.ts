/**
 * A non-waiting semaphore: `tryAcquire` hands back a release, or null when every slot is taken.
 * Price sheet PDFs (staff and public) share one to cap renders per API instance (plan §5); a
 * caller that gets null answers 429 at once rather than queueing behind CPU-bound work.
 */
export type Semaphore = {
  tryAcquire(): (() => void) | null
  readonly inUse: number
  /** Every slot taken: a caller can refuse before doing the work that leads to a render. */
  readonly full: boolean
}

export function createSemaphore(slots: number): Semaphore {
  let inUse = 0
  return {
    tryAcquire() {
      if (inUse >= slots) return null
      inUse += 1
      let released = false
      return () => {
        // Release once, whatever path the caller takes out.
        if (released) return
        released = true
        inUse -= 1
      }
    },
    get inUse() {
      return inUse
    },
    get full() {
      return inUse >= slots
    },
  }
}
