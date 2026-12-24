import { useBlocker } from '@tanstack/react-router'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { FLOW_COPY } from './import-copy'

/** Where the person is and where they're going: the path and the address's search. */
type Place = { pathname: string; search: unknown }
type Blocks = (current: Place, next: Place) => boolean

/** By default only another page asks: the steps' own Back and Next stay on this one. */
const otherPage: Blocks = (current, next) => current.pathname !== next.pathname

/**
 * Leaving the page mid-import asks first (plan §9): the steps' own Back and Next move within the
 * page and never ask. Leave discards the staged job; Stay (the primary answer) keeps everything.
 * A kind can ask on more than another page with `blocks` (the sales register: another project).
 */
export function LeaveGuard({
  active,
  rowsSent,
  onLeave,
  blocks = otherPage,
}: {
  active: boolean
  rowsSent: boolean
  onLeave: () => Promise<void>
  blocks?: Blocks
}) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => active && blocks(current, next),
    enableBeforeUnload: () => active,
    withResolver: true,
  })
  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => !open && blocker.reset?.()}
      title={FLOW_COPY.leaveTitle}
      cancelLabel={FLOW_COPY.stay}
      cancelPrimary
      confirmLabel={FLOW_COPY.leave}
      onConfirm={async () => {
        await onLeave()
        blocker.proceed?.()
      }}
    >
      {rowsSent ? FLOW_COPY.leaveBody : FLOW_COPY.leaveFileBody}
    </ConfirmDialog>
  )
}
