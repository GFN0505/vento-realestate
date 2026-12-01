import { useBlocker } from '@tanstack/react-router'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { IMPORT_COPY } from './import-words'

/**
 * Leaving the page mid-import asks first (plan §9): the steps' own Back and Next move within the
 * page and never ask. Leave discards the staged job; Stay keeps everything.
 */
export function LeaveGuard({
  active,
  rowsSent,
  onLeave,
}: {
  active: boolean
  rowsSent: boolean
  onLeave: () => Promise<void>
}) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => active && current.pathname !== next.pathname,
    enableBeforeUnload: () => active,
    withResolver: true,
  })
  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => !open && blocker.reset?.()}
      title={IMPORT_COPY.leaveTitle}
      cancelLabel={IMPORT_COPY.stay}
      confirmLabel={IMPORT_COPY.leave}
      onConfirm={async () => {
        await onLeave()
        blocker.proceed?.()
      }}
    >
      {rowsSent ? IMPORT_COPY.leaveBody : IMPORT_COPY.leaveFileBody}
    </ConfirmDialog>
  )
}
