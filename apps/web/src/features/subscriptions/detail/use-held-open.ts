import { useState } from 'react'

/**
 * Whether an overlay in the address may show: only someone allowed opens it, but once open it
 * stays while the address asks for it, even if a refresh turns `allowed` off meanwhile (the
 * server then refuses in the overlay's own words, and nothing typed is lost).
 */
export function useHeldOpen(wanted: boolean, allowed: boolean): boolean {
  const [held, setHeld] = useState(false)
  if (wanted && allowed && !held) setHeld(true)
  if (!wanted && held) setHeld(false)
  return wanted && (allowed || held)
}
