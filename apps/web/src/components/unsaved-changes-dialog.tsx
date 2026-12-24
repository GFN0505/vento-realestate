import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import type { UnsavedGuard } from '@/lib/use-unsaved-guard'

/** The leave-with-changes confirm for a page guarded by `useUnsavedGuard`. */
export function UnsavedChangesDialog({
  guard,
  title,
  confirmLabel = 'Discard',
  children = "Your changes aren't saved yet.",
}: {
  guard: UnsavedGuard
  /** "Discard changes to Organization?" */
  title: string
  confirmLabel?: string
  children?: string
}) {
  return (
    <ConfirmDialog
      open={guard.asking}
      onOpenChange={(open) => !open && guard.keepEditing()}
      title={title}
      confirmLabel={confirmLabel}
      cancelLabel="Keep editing"
      destructive
      onConfirm={guard.discard}
    >
      {children}
    </ConfirmDialog>
  )
}
