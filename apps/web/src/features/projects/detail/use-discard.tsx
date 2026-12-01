import { ConfirmDialog } from '@/components/confirm-dialog'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useSheetGuard } from '@/lib/use-sheet-guard'

/**
 * A sheet with unsaved changes asks before it goes, by Cancel, Esc, Back or a link: the
 * "Discard your changes?" confirm, and refusing keeps everything typed.
 */
export function useDiscard(dirty: boolean, guard: Guard, onClose: () => void, param = 'sheet') {
  const leave = useSheetGuard(dirty, param)
  guard.current = dirty
    ? () => {
        leave.ask()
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
