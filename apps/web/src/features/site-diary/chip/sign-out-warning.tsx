import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'

export type SignOutChoice = 'stay' | 'keep' | 'remove'

type Props = { count: number; answer: (choice: SignOutChoice) => void }

const entries = (n: number) => (n === 1 ? '1 entry' : `${n} entries`)

/**
 * "2 entries haven't synced" (spec, Offline): stay so they sync, sign out and keep them for the
 * next sign-in, or remove them from this phone (asked again: they never reached the server).
 */
export function SignOutWarning({ count, answer }: Props) {
  const [open, setOpen] = useState(true)
  const [removing, setRemoving] = useState(false)
  const close = (choice: SignOutChoice) => {
    setOpen(false)
    answer(choice)
  }
  const n = count

  if (removing) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => !next && close('stay')}
        title={`Remove ${entries(n)} from this phone?`}
        confirmLabel="Remove and sign out"
        cancelLabel="Stay signed in"
        destructive
        onConfirm={() => close('remove')}
      >
        {n === 1 ? "It hasn't" : "They haven't"} reached Vento Real Estate. The text and photos will
        be deleted from this phone, then you'll be signed out.
      </ConfirmDialog>
    )
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && close('stay')}
      title={`${n} ${n === 1 ? "entry hasn't" : "entries haven't"} synced`}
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
      If you sign out, {n === 1 ? 'it stays' : 'they stay'} on this phone until you sign in again.
    </ConfirmDialog>
  )
}
