import type { ParcelDetail } from '@vento/shared'
import type { ParcelSheet } from '../parcel-search'
import { AddEncumbranceSheet } from './add-encumbrance-sheet'
import { ClearEncumbranceSheet } from './clear-encumbrance-sheet'
import { EditEncumbranceSheet } from './edit-encumbrance-sheet'

export type EncumbranceSheetsProps = {
  parcel: ParcelDetail
  sheet: ParcelSheet | undefined
  /** `?enc=`: the encumbrance Edit or Clear works on. */
  encumbranceId: string | undefined
  /** What the viewer may open; a sheet they can't use stays shut even from a link. */
  allowed: { add: boolean; edit: boolean; clear: boolean }
  onClose: () => void
}

/** Add, Edit and Clear encumbrance in one chunk, loaded on intent, never with the page. */
export function EncumbranceSheets({
  parcel,
  sheet,
  encumbranceId,
  allowed,
  onClose,
}: EncumbranceSheetsProps) {
  const enc = parcel.encumbrances.find((e) => e.id === encumbranceId)
  return (
    <>
      <AddEncumbranceSheet
        open={sheet === 'encumbrance' && allowed.add}
        parcel={parcel}
        onClose={onClose}
      />
      <EditEncumbranceSheet
        open={sheet === 'encumbrance-edit' && allowed.edit}
        parcel={parcel}
        encumbrance={enc}
        onClose={onClose}
      />
      <ClearEncumbranceSheet
        open={sheet === 'clear' && allowed.clear}
        parcel={parcel}
        encumbrance={enc}
        onClose={onClose}
      />
    </>
  )
}
