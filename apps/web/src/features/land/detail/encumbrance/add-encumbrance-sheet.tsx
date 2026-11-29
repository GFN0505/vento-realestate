import type { ParcelDetail } from '@vento/shared'
import { GavelIcon } from 'lucide-react'
import { ENCUMBRANCE_COPY } from '../../encumbrance-words'
import { AddEncumbranceForm } from './add-encumbrance-form'
import { EncumbranceSheetShell } from './sheet-shell'

type Props = { open: boolean; parcel: ParcelDetail; onClose: () => void }

/**
 * Add encumbrance (boards EncumbranceAdd, EncumbranceMobile): a side sheet, full screen on
 * phones, held in the address (`?sheet=encumbrance`) so Back closes it.
 */
export function AddEncumbranceSheet({ open, parcel, onClose }: Props) {
  return (
    <EncumbranceSheetShell
      open={open}
      title={ENCUMBRANCE_COPY.add}
      description={`${parcel.name} · a court order, caveat, lien, family dispute or mortgage`}
      icon={GavelIcon}
      tone="rose"
      onClose={onClose}
    >
      {({ key, guard }) => (
        <AddEncumbranceForm key={key} parcel={parcel} guard={guard} onClose={onClose} />
      )}
    </EncumbranceSheetShell>
  )
}
