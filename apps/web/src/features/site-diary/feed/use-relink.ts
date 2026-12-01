import { useRef } from 'react'
import { msUntilLinksEnd } from './diary-queries'

/**
 * Whether a thumbnail that failed to load should fetch fresh links: only when the read's links
 * have ended (a phone that slept past the refresh), and once per link set. A photo that fails
 * for any other reason would otherwise re-read the entry, get new links and fail again, forever.
 */
export function shouldRelink(
  linksExpireAt: string | null,
  lastTried: string | null,
  now = Date.now(),
): boolean {
  if (!linksExpireAt || linksExpireAt === lastTried) return false
  return msUntilLinksEnd(linksExpireAt, now) === 0
}

/** An `onError` for a read's thumbnails: re-reads at most once per `linksExpireAt`. */
export function useRelink(linksExpireAt: string | null, refetch: () => void): () => void {
  const tried = useRef<string | null>(null)
  return () => {
    if (!shouldRelink(linksExpireAt, tried.current)) return
    tried.current = linksExpireAt
    refetch()
  }
}
