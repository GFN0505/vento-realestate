/*
 * Reading again while the server works in the background (Taxes' credit-note emails, Paystack's
 * buyers' accounts): often at first, slower after a while, and not at all after a limit, so a
 * stuck queue never keeps a phone polling. Each read keeps its own clock by query hash.
 */

export type PollTimes = {
  /** The first interval. */
  every: number
  /** The interval doubles each time this long has passed... */
  slowerEvery: number
  /** ...up to this. */
  max: number
  /** Then polling stops. */
  stopAfter: number
}

export type Poller = {
  /** The next poll for a read that is (or isn't) waiting, or false to stop. */
  pollEvery: (hash: string, waiting: boolean, now?: number) => number | false
  /**
   * New work was just started: every read polls afresh. Call it before invalidating, since a
   * read that stopped polling only asks again after its next fetch.
   */
  restart: () => void
}

export function createPoller(t: PollTimes): Poller {
  const since = new Map<string, number>()
  return {
    pollEvery(hash, waiting, now = Date.now()) {
      if (!waiting) {
        since.delete(hash)
        return false
      }
      const start = since.get(hash) ?? now
      since.set(hash, start)
      const waited = now - start
      if (waited >= t.stopAfter) return false
      return Math.min(t.every * 2 ** Math.floor(waited / t.slowerEvery), t.max)
    },
    restart: () => since.clear(),
  }
}
