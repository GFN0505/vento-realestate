import type { ContactDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/*
 * The buyer sheet (Add, Edit, Add as buyer) comes in its own chunk with the countries table,
 * fetched when someone heads for a button, never with the list or the profile.
 */

let promise: Promise<typeof import('./buyer-sheet')> | null = null
let loaded = false
const load = () => {
  promise ??= import('./buyer-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  loaded = true
  return promise
}

export const preloadBuyerSheet = () => void load().catch(() => {})

const BuyerSheet = lazy(() => load().then((m) => ({ default: m.BuyerSheet })))

export type BuyerSheetProps = {
  open: boolean
  mode: 'add' | 'edit' | 'add-role'
  /** The contact being edited or given the buyer role; null adds a new one. */
  contact: ContactDetail | null
  onClose: () => void
}

export function LazyBuyerSheet(props: BuyerSheetProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <BuyerSheet {...props} />
    </Suspense>
  )
}
