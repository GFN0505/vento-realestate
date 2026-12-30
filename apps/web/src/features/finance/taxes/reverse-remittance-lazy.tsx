import { lazy, Suspense } from 'react'
import type { ReverseRemittanceProps } from './reverse-remittance-sheet'

/* Reverse remittance comes in its own chunk, fetched the first time it opens. */

let loaded = false
const ReverseRemittanceSheet = lazy(() =>
  import('./reverse-remittance-sheet').then((m) => {
    loaded = true
    return { default: m.ReverseRemittanceSheet }
  }),
)

export function LazyReverseRemittance(props: ReverseRemittanceProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <ReverseRemittanceSheet {...props} />
    </Suspense>
  )
}
