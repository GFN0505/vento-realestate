import type { OpeningLine } from '@vento/shared'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { ListPlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { LineForm } from './line-form'
import type { OpeningActions } from './use-opening-actions'

type Props = {
  entityId: string
  startOn: string | null
  /** `add`, a line to edit, or undefined (closed). */
  target: 'add' | OpeningLine | undefined
  actions: OpeningActions
  onClose: () => void
  /** An adjustment's lines correct the opening balances; they don't come from the old books. */
  adjusting?: boolean
}

/**
 * Add line / Edit line (`pattern`: side sheet; `?sheet=line` or `?sheet=line&line=<id>`). Full
 * screen on phones with the main button above the keyboard; asks before losing what was typed.
 */
export function LineSheet({
  entityId,
  startOn,
  target,
  actions,
  onClose,
  adjusting = false,
}: Props) {
  const guard: Guard = useRef(null)
  // The last target stays on screen while the sheet slides out.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) setShown(target)
  // Each opening starts a fresh form.
  const [open, setOpen] = useState(Boolean(target))
  const [round, setRound] = useState(0)
  if (Boolean(target) !== open) {
    setOpen(Boolean(target))
    if (target) setRound((r) => r + 1)
  }
  const line = shown && shown !== 'add' ? shown : null
  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      <SheetFrame
        title={line ? `Edit ${line.code} ${line.accountName}` : 'Add line'}
        description={
          adjusting
            ? line
              ? 'A correction to the opening balances, dated the start.'
              : 'A correction dated the start. Enter adds it and starts the next.'
            : line
              ? 'The balance from your old books at the start.'
              : 'A balance from your old books at the start. Enter adds it and starts the next.'
        }
        lead={<ListPlusIcon aria-hidden className="size-5 text-muted-foreground" />}
        onOpenAutoFocus={focusOnOpen("select[name='accountId']")}
      >
        {shown && (
          <LineForm
            key={`${line?.id ?? 'add'}:${round}`}
            entityId={entityId}
            startOn={startOn}
            line={line}
            actions={actions}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}
