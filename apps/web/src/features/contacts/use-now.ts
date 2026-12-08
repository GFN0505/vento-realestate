import { useEffect, useState } from 'react'

/** The time now, ticking each minute while the page is open (a buyer's local time stays true). */
export function useNow(enabled: boolean): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!enabled) return
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [enabled])
  return now
}
