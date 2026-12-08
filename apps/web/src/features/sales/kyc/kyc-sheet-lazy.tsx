import type { ContactDetail, KycDetail } from '@vento/shared'
import { lazy, type RefObject, Suspense } from 'react'

/*
 * The KYC sheet comes in its own chunk (the upload, the photo re-encoder and the countries
 * table), fetched when someone heads for Add or Edit KYC, never with the profile.
 */

let promise: Promise<typeof import('./kyc-sheet')> | null = null
let loaded = false
const load = () => {
  promise ??= import('./kyc-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  loaded = true
  return promise
}

export const preloadKycSheet = () => void load().catch(() => {})

const KycSheet = lazy(() => load().then((m) => ({ default: m.KycSheet })))

export type KycSheetProps = {
  open: boolean
  contact: ContactDetail
  kyc: KycDetail
  onClose: () => void
  /** Where focus goes when the sheet closes (the button that opened it). */
  returnFocus?: RefObject<HTMLElement | null>
}

export function LazyKycSheet(props: KycSheetProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <KycSheet {...props} />
    </Suspense>
  )
}
