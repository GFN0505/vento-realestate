import { lazy, Suspense } from 'react'

/*
 * The unit sheet, Edit unit and Unit types come in their own chunks, fetched when someone heads
 * for a tile or a button, never with the grid.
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

const sheet = door(() => import('./unit-sheet'))
const edit = door(() => import('./edit-unit-sheet'))
const types = door(() => import('./unit-types-sheet'))

export const preloadUnitSheet = () => void sheet.load().catch(() => {})
export const preloadEditUnit = () => void edit.load().catch(() => {})

const UnitSheet = lazy(() => sheet.load().then((m) => ({ default: m.UnitSheet })))
const EditUnitSheet = lazy(() => edit.load().then((m) => ({ default: m.EditUnitSheet })))
const UnitTypesSheet = lazy(() => types.load().then((m) => ({ default: m.UnitTypesSheet })))

export type UnitSheetProps = {
  /** The unit the sheet is open for (`?unit=`); undefined closes it. */
  unitId: string | undefined
  onClose: () => void
  onEdit: (id: string) => void
  /** The project's name shows under the unit when the page spans projects. */
  showProject?: boolean
}

export function LazyUnitSheet(props: UnitSheetProps) {
  if (!props.unitId && !sheet.loaded) return null
  return (
    <Suspense fallback={null}>
      <UnitSheet {...props} />
    </Suspense>
  )
}

export type EditUnitSheetProps = { unitId: string | undefined; onClose: () => void }

export function LazyEditUnitSheet(props: EditUnitSheetProps) {
  if (!props.unitId && !edit.loaded) return null
  return (
    <Suspense fallback={null}>
      <EditUnitSheet {...props} />
    </Suspense>
  )
}

export type UnitTypesSheetProps = { projectId: string | undefined; onClose: () => void }

export function LazyUnitTypesSheet(props: UnitTypesSheetProps) {
  if (!props.projectId && !types.loaded) return null
  return (
    <Suspense fallback={null}>
      <UnitTypesSheet {...props} />
    </Suspense>
  )
}
