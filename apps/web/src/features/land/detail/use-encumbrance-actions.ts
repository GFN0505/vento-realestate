import type { Encumbrance, ParcelDetail } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import type { CardActions } from './encumbrance-card'
import { preloadEncumbranceSheets } from './encumbrance-sheet-lazy'
import type { ParcelAbilities } from './parcel-abilities'
import type { ParcelAddress } from './use-parcel-address'

/**
 * What the banner, the Encumbrances tab, the ⋯ menu and ⌘K do with encumbrances: open Add, Edit
 * or Clear through the address (so Back closes them), each null when the viewer can't.
 */
export function useEncumbranceActions(
  abilities: ParcelAbilities,
  address: ParcelAddress,
): CardActions & { onAdd: (() => void) | null } {
  const access = useEffectiveAccess()
  const open = (sheet: 'encumbrance-edit' | 'clear') => (enc: Encumbrance) => {
    preloadEncumbranceSheets()
    address.openSheet(sheet, { enc: enc.id })
  }
  return {
    onAdd: abilities.recordEncumbrance
      ? () => {
          preloadEncumbranceSheets()
          address.openSheet('encumbrance')
        }
      : null,
    edit: abilities.editEncumbrance ? open('encumbrance-edit') : null,
    clear: abilities.clearEncumbrance ? open('clear') : null,
    canApprove: can(access.permissions, 'land', 'approve'),
    onIntent: preloadEncumbranceSheets,
  }
}

/** Which encumbrance sheets the viewer may open (a link to one they can't use stays shut). */
export const allowedEncumbranceSheets = (a: ParcelAbilities) => ({
  add: a.recordEncumbrance,
  edit: a.editEncumbrance,
  clear: a.clearEncumbrance,
})

/** "Clear the caveat first": why Archive is off while an encumbrance is active. */
export function archiveBlockedBy(parcel: ParcelDetail): Encumbrance | null {
  return parcel.encumbrances.find((e) => e.status === 'active') ?? null
}
