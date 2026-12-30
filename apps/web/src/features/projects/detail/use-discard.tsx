import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import type { RefObject } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useSheetGuard } from '@/lib/use-sheet-guard'

/**
 * A sheet with unsaved changes asks before it goes, by Cancel, Esc, Back or a link: the
 * "Discard your changes?" confirm, and refusing keeps everything typed.
 */
export function useDiscard(
  dirty: boolean,
  guard: Guard,
  onClose: () => void,
  param = 'sheet',
  /** Keep editing as the primary button, where losing the input costs a call's details. */
  {
    keepEditingPrimary = false,
    returnFocus,
  }: {
    keepEditingPrimary?: boolean
    /** Where Keep editing puts focus (the first field), however the confirm was reached. */
    returnFocus?: RefObject<HTMLElement | null>
  } = {},
) {
  const leave = useSheetGuard(dirty, param)
  guard.current = dirty
    ? () => {
        // Esc again while the confirm is up means "keep editing", whichever layer hears it
        // first (the confirm's own Esc handler can register a frame after it shows).
        if (leave.asking) leave.keepEditing()
        else leave.ask()
        return false
      }
    : null
  return {
    cancel: () => (dirty ? leave.ask() : onClose()),
    saved: () => {
      guard.current = null
      leave.release()
    },
    dialog: (
      <ConfirmDialog
        open={leave.asking}
        onOpenChange={(open) => !open && leave.keepEditing()}
        title="Discard your changes?"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        cancelPrimary={keepEditingPrimary}
        returnFocus={returnFocus}
        onConfirm={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      >
        What you've entered here isn't saved yet.
      </ConfirmDialog>
    ),
  }
}
