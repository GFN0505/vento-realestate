import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { Button } from '@vento/ui/ui/button'
import type { ReactNode } from 'react'
import { FLOW_COPY } from './import-copy'

const box = 'rounded-lg border bg-muted/40 px-4 py-3 text-sm'

/**
 * A job in the address that isn't this person's waiting import here (S4, C3): said in place, with
 * the way back to Upload as the one action; the steps read from the start (UI review 4).
 */
export function JobGone({ children, onChoose }: { children: ReactNode; onChoose: () => void }) {
  return (
    <div role="alert" className={`flex flex-col items-start gap-2 ${box}`}>
      {children}
      <Button onClick={onChoose} className="max-md:h-11">
        Choose a file
      </Button>
    </div>
  )
}

/** Checking again from Map after fixes in the preview starts over, so it asks first. */
export function RecheckDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={FLOW_COPY.recheckTitle}
      confirmLabel={FLOW_COPY.recheck}
      onConfirm={onConfirm}
    >
      {FLOW_COPY.recheckBody}
    </ConfirmDialog>
  )
}
