import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { type ComponentProps, lazy, Suspense } from 'react'
import type { BillFormPage as Page } from './bill-form-page'

/*
 * New bill and a draft's form come in their own chunk (Finance slice 9: the bill page's budget
 * needed the room). The route's loader starts the download on the way to New bill, hover included.
 */

let promise: Promise<typeof import('./bill-form-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  promise ??= import('./bill-form-page').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadBillForm = () => void load().catch(() => {})

const FormPage = lazy(() => load().then((m) => ({ default: m.BillFormPage })))

export function LazyBillFormPage(props: ComponentProps<typeof Page>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <FormPage {...props} />
    </Suspense>
  )
}
