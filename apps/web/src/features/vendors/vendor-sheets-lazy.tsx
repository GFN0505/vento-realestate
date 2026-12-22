import type { VendorDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/*
 * The vendor sheet (Add and Edit), the registration sheet and Remove registration's dialog come
 * in their own chunks, fetched when someone heads for a button, never with the list or the
 * profile.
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

const vendor = door(() => import('./vendor-sheet'))
const registration = door(() => import('./registration-sheet'))
const remove = door(() => import('./remove-registration-dialog'))

export const preloadVendorSheet = () => void vendor.load().catch(() => {})
export const preloadRegistrationSheet = () => void registration.load().catch(() => {})

const VendorSheet = lazy(() => vendor.load().then((m) => ({ default: m.VendorSheet })))
const RegistrationSheet = lazy(() =>
  registration.load().then((m) => ({ default: m.RegistrationSheet })),
)

const RemoveDialog = lazy(() =>
  remove.load().then((m) => ({ default: m.RemoveRegistrationDialog })),
)

export type RemoveRegistrationProps = {
  vendor: VendorDetail
  /** The registration the dialog is open for (`?remove=`); undefined closes it. */
  registrationId: string | undefined
  onClose: () => void
}

/** Remove registration's reason dialog: its code (and the shared schema) only once asked for. */
export function LazyRemoveRegistration(props: RemoveRegistrationProps) {
  if (!props.registrationId && !remove.loaded) return null
  return (
    <Suspense fallback={null}>
      {/* Keyed by registration: each one opens clean, with no reason or error left over. */}
      <RemoveDialog key={props.registrationId ?? 'none'} {...props} />
    </Suspense>
  )
}

export type VendorSheetProps = {
  open: boolean
  /** Edit this vendor; null adds one. */
  vendor: VendorDetail | null
  onClose: () => void
}

export function LazyVendorSheet(props: VendorSheetProps) {
  if (!props.open && !vendor.loaded) return null
  return (
    <Suspense fallback={null}>
      <VendorSheet {...props} />
    </Suspense>
  )
}

export type RegistrationSheetProps = {
  open: boolean
  vendor: VendorDetail
  /** The registration being renewed: its body comes pre-picked. */
  renewId: string | undefined
  onClose: () => void
}

export function LazyRegistrationSheet(props: RegistrationSheetProps) {
  if (!props.open && !registration.loaded) return null
  return (
    <Suspense fallback={null}>
      <RegistrationSheet {...props} />
    </Suspense>
  )
}
