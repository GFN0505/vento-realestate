import { lazy, Suspense } from 'react'
import type { PriceListSheetKind } from './price-lists-search'

/* The price-list sheet comes in its own chunk (with the shared schema and decimal rules). */

let promise: Promise<typeof import('./price-list-sheet')> | null = null
const load = () => {
  promise ??= import('./price-list-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

/** On hover or focus of New price list, Schedule next phase or a list. */
export const preloadPriceListSheet = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.PriceListSheet })))

export type PriceListSheetProps = {
  projectId: string
  projectName: string
  /** A list's sheet (`?list=`). */
  listId: string | undefined
  /** A blank draft, or Schedule next phase (`?sheet=`). */
  kind: PriceListSheetKind | undefined
  /** A draft just made: its sheet takes the new one's place. */
  onCreated: (id: string) => void
  /** An approved list's **Schedule next phase**: its sheet gives way to the new one. */
  onNextPhase: () => void
  onClose: () => void
}

export function LazyPriceListSheet(props: PriceListSheetProps) {
  const open = Boolean(props.listId || props.kind)
  if (!open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
