import { useEffect } from 'react'

/** Every tab on the admin host ends the same way, signed in or not (one name, decision 0022). */
export const TITLE_SUFFIX = 'Vento Real Estate staff'

/** "Organizations · Vento Real Estate staff", so screen readers announce where you are. */
export function useConsoleTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · ${TITLE_SUFFIX}`
  }, [title])
}
