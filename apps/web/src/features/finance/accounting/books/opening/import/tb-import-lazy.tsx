import { type ComponentProps, lazy, Suspense } from 'react'
import type { TbImportSheet } from './tb-import-sheet'

/** The import steps and the file reader load only when Import trial balance is opened. */
const Sheet = lazy(() => import('./tb-import-sheet').then((m) => ({ default: m.TbImportSheet })))

export const preloadTbImport = () => void import('./tb-import-sheet').catch(() => {})

export function LazyTbImport(props: ComponentProps<typeof TbImportSheet>) {
  if (!props.open) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
