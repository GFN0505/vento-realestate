import { lazy, Suspense } from 'react'

/*
 * The material's sheet and Add quote come in their own chunks, fetched when someone heads for a
 * row or the button, never with the table.
 */

function door<T>(load: () => Promise<T>) {
  let promise: Promise<T> | null = null
  return {
    get loaded() {
      return promise !== null
    },
    load: () => {
      promise ??= load().catch((error: unknown) => {
        promise = null
        throw error
      })
      return promise
    },
  }
}

const material = door(() => import('./material-sheet'))
const quote = door(() => import('./quote-sheet'))

export const preloadMaterialSheet = () => void material.load().catch(() => {})
export const preloadQuoteSheet = () => void quote.load().catch(() => {})

const MaterialSheet = lazy(() => material.load().then((m) => ({ default: m.MaterialSheet })))
const QuoteSheet = lazy(() => quote.load().then((m) => ({ default: m.QuoteSheet })))

export type MaterialSheetProps = {
  /** The material shown; undefined closes the sheet. */
  materialId: string | undefined
  onClose: () => void
  /** Add quote, preset to this material. Null without projects.create. */
  onAddQuote: ((materialId: string) => void) | null
}

export function LazyMaterialSheet(props: MaterialSheetProps) {
  if (!props.materialId && !material.loaded) return null
  return (
    <Suspense fallback={null}>
      <MaterialSheet {...props} />
    </Suspense>
  )
}

export type QuoteSheetProps = {
  open: boolean
  /** The material it starts on (from its sheet). */
  presetId: string | undefined
  onClose: () => void
}

export function LazyQuoteSheet(props: QuoteSheetProps) {
  if (!props.open && !quote.loaded) return null
  return (
    <Suspense fallback={null}>
      <QuoteSheet {...props} />
    </Suspense>
  )
}
