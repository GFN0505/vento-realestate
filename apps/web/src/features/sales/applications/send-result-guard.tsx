import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useSheetGuard } from '@/lib/use-sheet-guard'

/**
 * The link is shown once. Until it's been copied or shared (or **Done** pressed), closing the
 * sheet by Esc, ✕ or Back asks first, so a link isn't lost unseen.
 */
export function useResultGuard(kept: boolean, guard: Guard, onClose: () => void) {
  const leave = useSheetGuard(!kept)
  guard.current = kept
    ? null
    : () => {
        if (leave.asking) leave.keepEditing()
        else leave.ask()
        return false
      }
  return {
    /** Copy, Share or Done: closing no longer asks. */
    release: () => {
      guard.current = null
      leave.release()
    },
    dialog: (
      <ConfirmDialog
        open={leave.asking}
        onOpenChange={(open) => !open && leave.keepEditing()}
        title="Close without the link?"
        confirmLabel="Close"
        cancelLabel="Keep it open"
        onConfirm={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      >
        The link is shown only once. Copy or share it first, or use Send again later.
      </ConfirmDialog>
    ),
  }
}
