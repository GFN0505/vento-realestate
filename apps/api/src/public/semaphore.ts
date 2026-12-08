/**
 * A non-waiting semaphore: `tryAcquire` hands back a release, or null when every slot is taken.
 * The public PDF route uses it to cap renders per API instance (plan §5); a caller that gets null
 * answers 429 at once rather than queueing behind CPU-bound work.
 */
export type Semaphore = { tryAcquire(): (() => void) | null; readonly inUse: number }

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
  }
}
