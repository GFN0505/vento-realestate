import { useCallback, useEffect, useRef, useState } from 'react'
import type { Fix } from '../photos/prepare'

// The phone's location while the entry form is open, and only then (decision 0032): never in
// the background. Refusing permission still saves ("Location not available").

export type LocationStatus = 'locating' | 'ready' | 'unavailable'

/** A fix older than this isn't "where the entry was saved". */
export const FIX_MAX_AGE_MS = 2 * 60_000

export function useLocation() {
  const [status, setStatus] = useState<LocationStatus>('locating')
  const [fix, setFix] = useState<Fix | null>(null)
  const latest = useRef<Fix | null>(null)

  useEffect(() => {
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined
    if (!geo) {
      setStatus('unavailable')
      return
    }
    const id = geo.watchPosition(
      (position) => {
        const next: Fix = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: Math.min(100_000, Math.round(position.coords.accuracy)),
          at: new Date(position.timestamp).toISOString(),
        }
        latest.current = next
        setFix(next)
        setStatus('ready')
      },
      () => {
        if (!latest.current) setStatus('unavailable')
      },
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 20_000 },
    )
    return () => geo.clearWatch(id)
  }, [])

  /** The last fix if it's at most 2 minutes old: what a save or a photo records. */
  const freshFix = useCallback((now = Date.now()): Fix | null => {
    const last = latest.current
    return last && now - Date.parse(last.at) <= FIX_MAX_AGE_MS ? last : null
  }, [])

  return { status, fix, freshFix }
}

const coordinate = (value: number, positive: string, negative: string) =>
  `${Math.abs(value).toFixed(4)}° ${value >= 0 ? positive : negative}`

/** "6.4698° N, 3.5852° E". */
export function coordinatesText(fix: Pick<Fix, 'lat' | 'lng'>): string {
  return `${coordinate(fix.lat, 'N', 'S')}, ${coordinate(fix.lng, 'E', 'W')}`
}
