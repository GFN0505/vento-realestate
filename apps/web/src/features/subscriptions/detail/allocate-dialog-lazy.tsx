import { lazy, Suspense } from 'react'
import type { AllocateDialogProps } from './allocate-dialog'
import type { ReissueDialogProps } from './reissue-dialog'

/* The allocation confirms come in their own small chunk, the first time one opens. */

const loadAllocate = () => import('./allocate-dialog')
const Allocate = lazy(() => loadAllocate().then((m) => ({ default: m.AllocateDialog })))
const Reissue = lazy(() => import('./reissue-dialog').then((m) => ({ default: m.ReissueDialog })))

/** On hover or focus of **Issue allocation letter**, so the confirm opens at once. */
export const preloadAllocate = () => void loadAllocate()

export function LazyAllocateDialog({ open, ...props }: AllocateDialogProps & { open: boolean }) {
  if (!open) return null
  return (
    <Suspense fallback={null}>
      <Allocate {...props} />
    </Suspense>
  )
}

export function LazyReissueDialog({ open, ...props }: ReissueDialogProps & { open: boolean }) {
  if (!open) return null
  return (
    <Suspense fallback={null}>
      <Reissue {...props} />
    </Suspense>
  )
}
