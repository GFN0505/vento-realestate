import type { SubscriptionDetail } from '@vento/shared'
import { CircleAlertIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Switch } from '@/components/ui/switch'
import { client } from '@/lib/orpc'
import {
  allocatedToast,
  confirmBody,
  confirmLabel,
  confirmTitle,
  heldLine,
} from './allocation-words'
import { useAllocate } from './use-allocate'
import { useOpenerFocus } from './use-opener-focus'

export type AllocateDialogProps = {
  s: SubscriptionDetail
  onClose: () => void
  /** Share the new letter from the toast (phones' share sheet, else a download). */
  onShare: (version: number) => void
}

/**
 * Issue allocation letter's confirm (board SubscriptionDetail, plan §6): who gets which unit, what
 * they've paid, and that there's no undo. "Email the letter" is on; Cancel ("Not now") has focus,
 * so Enter never allocates by accident. Opened from the header or Home (`?allocate=1`).
 */
export function AllocateDialog({ s, onClose, onShare }: AllocateDialogProps) {
  const id = useId()
  const [email, setEmail] = useState(true)
  useOpenerFocus()
  const allocation = useAllocate(s, (out) => allocatedToast(s, out.letter, email), onShare)
  const held = heldLine(s.money)

  async function allocate() {
    const done = await allocation.run(() =>
      client.sales.subscriptions.allocate({
        id: s.id,
        expectedVersion: s.version,
        emailLetter: email,
      }),
    )
    if (done) onClose()
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={confirmTitle(s)}
      confirmLabel={confirmLabel(s)}
      cancelLabel="Not now"
      pending={allocation.pending}
      onConfirm={() => void allocate()}
      extra={
        <div className="flex flex-col gap-3">
          {held && (
            <p
              role="note"
              className="flex items-start gap-2 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg"
            >
              <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
              {held}
            </p>
          )}
          <label
            htmlFor={`${id}-email`}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px]"
          >
            Email the letter to {s.buyer.name}
            <Switch
              id={`${id}-email`}
              checked={email}
              onCheckedChange={setEmail}
              disabled={allocation.pending}
            />
          </label>
          <p role="alert" className="text-[13px] text-destructive empty:hidden">
            {allocation.problem}
          </p>
        </div>
      }
    >
      {confirmBody(s)}
    </ConfirmDialog>
  )
}
