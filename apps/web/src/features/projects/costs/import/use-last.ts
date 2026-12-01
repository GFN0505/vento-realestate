import { useRef } from 'react'

/** The last non-null value: a closing dialog keeps its words instead of flickering to empty. */
export function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value)
  if (value !== null) last.current = value
  return last.current
}
