import { lazy, Suspense } from 'react'

/* The Letter terms sheet comes in its own small chunk, the first time it opens. */

const Sheet = lazy(() =>
  import('./letter-terms-sheet').then((m) => ({ default: m.LetterTermsSheet })),
)

export type LetterTermsProps = {
  open: boolean
  project: { id: string; name: string }
  onClose: () => void
}

export function LazyLetterTermsSheet(props: LetterTermsProps) {
  if (!props.open) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
