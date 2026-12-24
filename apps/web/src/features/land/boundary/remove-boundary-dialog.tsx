import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { BOUNDARY_COPY, removeBody, removeTitle } from './boundary-words'

type Props = {
  open: boolean
  parcelName: string
  beaconCount: number
  pending: boolean
  onOpenChange: (open: boolean) => void
  onRemove: () => void
}

/**
 * Remove boundary (`pattern`): a correction, not an archive (owner, question 8). It asks first
 * because the beacons leave the parcel; they stay in the activity, and the survey plan in the vault.
 */
export function RemoveBoundaryDialog({
  open,
  parcelName,
  beaconCount,
  pending,
  onOpenChange,
  onRemove,
}: Props) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={removeTitle}
      confirmLabel={BOUNDARY_COPY.remove}
      destructive
      pending={pending}
      onConfirm={onRemove}
    >
      {removeBody(parcelName, beaconCount)}
    </ConfirmDialog>
  )
}
