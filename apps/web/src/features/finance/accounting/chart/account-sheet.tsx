import type { AccountRow } from '@vento/shared'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { BookOpenIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { AddAccountForm } from './add-account-form'
import { accountName, CHART_COPY } from './chart-words'
import { RenameAccountForm } from './rename-account-form'

type Props = {
  /** `add`, an account to rename, or undefined (closed). */
  target: 'add' | AccountRow | undefined
  onClose: () => void
}

/**
 * Add account, or Rename (`pattern`: side sheet, plan §7; `?sheet=add-account|rename&account=`).
 * Full screen on phones with the main button stuck above the keyboard; asks before losing what
 * was typed.
 */
export function AccountSheet({ target, onClose }: Props) {
  const guard: Guard = useRef(null)
  // The last target stays on screen while the sheet slides out.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) setShown(target)
  // Each opening starts a fresh form (what was typed went with Discard or Save).
  const [open, setOpen] = useState(Boolean(target))
  const [round, setRound] = useState(0)
  if (Boolean(target) !== open) {
    setOpen(Boolean(target))
    if (target) setRound((r) => r + 1)
  }
  const account = shown && shown !== 'add' ? shown : null
  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      <SheetFrame
        title={account ? `Rename ${accountName(account)}` : CHART_COPY.add}
        description={
          account
            ? 'The new name shows in every company and in past entries.'
            : 'One chart for every company.'
        }
        lead={<BookOpenIcon aria-hidden className="size-5 text-muted-foreground" />}
        onOpenAutoFocus={focusOnOpen(account ? "input[name='name']" : "input[name='code']")}
      >
        {shown === 'add' && <AddAccountForm key={round} guard={guard} onClose={onClose} />}
        {account && (
          <RenameAccountForm
            // Not the version: a refetch while typing must keep what was typed (`stale` covers it).
            key={`${account.id}:${round}`}
            account={account}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}
