import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { Button } from '@vento/ui/ui/button'
import { useState } from 'react'
import { hasOrHave, kindsWords } from '../outbox/kind-words'
import type { KindCounts } from '../outbox/outbox'

export type SignOutChoice = 'stay' | 'keep' | 'remove'

type Props = { counts: KindCounts; answer: (choice: SignOutChoice) => void }

/**
 * "2 entries haven't synced", "1 entry and 1 delivery haven't synced" (spec, Offline): stay so they sync, sign out and keep them for the
 * next sign-in, or remove them from this phone (asked again: they never reached the server).
 */
export function SignOutWarning({ counts, answer }: Props) {
  const [open, setOpen] = useState(true)
  const [removing, setRemoving] = useState(false)
  const close = (choice: SignOutChoice) => {
    setOpen(false)
    answer(choice)
  }
  const one = counts.diary + counts.goods === 1
  const what = kindsWords(counts)

  if (removing) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => !next && close('stay')}
        title={`Remove ${what} from this phone?`}
        confirmLabel="Remove and sign out"
        cancelLabel="Stay signed in"
        destructive
        onConfirm={() => close('remove')}
      >
        {one ? "It hasn't" : "They haven't"} reached Vento Real Estate. What was entered and the
        photos will be deleted from this phone, then you'll be signed out.
      </ConfirmDialog>
    )
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && close('stay')}
      title={`${what} ${hasOrHave(counts)} synced`}
      confirmLabel="Sign out anyway"
      cancelLabel="Stay signed in"
      onConfirm={() => close('keep')}
      extra={
        <Button
          type="button"
          variant="ghost"
          className="self-start px-0 text-destructive hover:bg-transparent hover:text-destructive hover:underline max-sm:h-11"
          onClick={() => setRemoving(true)}
        >
          Remove from this phone
        </Button>
      }
    >
      If you sign out, {one ? 'it stays' : 'they stay'} on this phone until you sign in again.
    </ConfirmDialog>
  )
}
