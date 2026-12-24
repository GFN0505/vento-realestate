import type { EndKind, SubscriptionDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { confirmWords, END_COPY } from './ending-words'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  s: Pick<SubscriptionDetail, 'number' | 'unit' | 'letters' | 'allocationLetters'>
  kind: EndKind
  pending: boolean
  onConfirm: () => void
}

/**
 * Nothing received (question 1): ending runs at once, and it can't be undone (the schedule and
 * letters are frozen void and the unit may be re-reserved within seconds), so it asks first instead
 * of offering Undo. "Cancel SUB-0044?" · **Keep sale** · **Cancel subscription**.
 */
export function EndConfirmDialog({ open, onOpenChange, s, kind, pending, onConfirm }: Props) {
  const words = confirmWords(s, kind)
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={words.title}
      confirmLabel={words.confirm}
      cancelLabel={END_COPY.keep}
      destructive
      pending={pending}
      onConfirm={onConfirm}
    >
      {words.body}
    </ConfirmDialog>
  )
}
