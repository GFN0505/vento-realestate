import { type ComponentType, lazy, Suspense } from 'react'
import type { ImportHistoryProps } from '@/features/import/import-history-lazy'

/*
 * The sales register's import history comes in its own chunk, when someone opens it (or points
 * at the ⋯ first). The BoQ's loader (import-history-lazy) is the same few lines; sharing it would
 * give Home's first load one more chunk name to carry, and it's at its budget.
 */

type Sheet = ComponentType<ImportHistoryProps>
let promise: Promise<Sheet> | null = null
function once(): Promise<Sheet> {
  promise ??= import('./register-history-sheet')
    .then((m) => m.RegisterHistorySheet)
    .catch((error: unknown) => {
      promise = null
      throw error
    })
  return promise
}

export const preloadRegisterHistory = () => void once().catch(() => {})

const LazySheet = lazy(() => once().then((component) => ({ default: component })))

export function LazyRegisterHistory(props: ImportHistoryProps) {
  // Asked for already, it stays mounted so it can animate closed.
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <LazySheet {...props} />
    </Suspense>
  )
}
