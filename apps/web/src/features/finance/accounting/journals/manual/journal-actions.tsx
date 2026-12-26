import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, LoaderCircleIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { SendBlock } from './journal-balance'
import { BLOCK_ID, DIFF_ID } from './journal-totals'
import { JOURNAL_COPY } from './journal-words'
import type { Pending } from './use-journal-save'

const OFFLINE_ID = 'journal-offline'

type Props = {
  pending: Pending
  /** Why Send for approval is off, or null. */
  block: SendBlock | null
  /** A saved draft can be discarded; a new journal is simply closed. */
  canDiscard: boolean
  onSave: () => void
  onSend: () => void
  /** Send pressed while off: show what's missing (the reason field, say). */
  onBlocked: () => void
  onDiscard: () => Promise<boolean>
}

/**
 * **Send for approval** (primary), **Save draft**, and ⋯ **Discard draft** (plan §7). Send stays
 * focusable while off, with why linked to it, so a keyboard user hears what's missing.
 */
export function JournalActions({
  pending,
  block,
  canDiscard,
  onSave,
  onSend,
  onBlocked,
  onDiscard,
}: Props) {
  const online = useOnline()
  const [confirming, setConfirming] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const busy = pending !== null
  const sendOff = block !== null
  const why = [block && (block.kind === 'unbalanced' ? DIFF_ID : BLOCK_ID), !online && OFFLINE_ID]
  return (
    <div className="flex flex-col gap-2">
      {!online && (
        <p id={OFFLINE_ID} role="status" className="text-right text-muted-foreground text-xs">
          {JOURNAL_COPY.offline}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        {canDiscard && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={more}
                type="button"
                variant="ghost"
                size="icon"
                aria-label={JOURNAL_COPY.moreActions}
                disabled={busy}
                className="max-md:size-12"
              >
                <EllipsisIcon aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top">
              <DropdownMenuItem onSelect={() => setConfirming(true)} className="max-md:min-h-11">
                <Trash2Icon aria-hidden />
                {JOURNAL_COPY.discardDraft}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={onSave}
          disabled={busy || !online}
          aria-busy={pending === 'save' || undefined}
          aria-describedby={online ? undefined : OFFLINE_ID}
          className="max-md:h-12 max-md:flex-1"
        >
          {pending === 'save' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {JOURNAL_COPY.saveDraft}
        </Button>
        <Button
          type="button"
          onClick={() => (sendOff ? onBlocked() : onSend())}
          disabled={busy || !online}
          aria-disabled={sendOff || undefined}
          aria-describedby={why.filter(Boolean).join(' ') || undefined}
          className="aria-disabled:opacity-50 max-md:h-12 max-md:flex-1"
        >
          {pending === 'send' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {JOURNAL_COPY.sendForApproval}
        </Button>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={JOURNAL_COPY.discardTitle}
          confirmLabel={JOURNAL_COPY.discardDraft}
          destructive
          pending={pending === 'discard'}
          returnFocus={more}
          // Closed either way: a refusal (someone else saved, or it was sent) is said in the foot.
          onConfirm={() => void onDiscard().finally(() => setConfirming(false))}
        >
          {JOURNAL_COPY.discardBody}
        </ConfirmDialog>
      </div>
    </div>
  )
}
