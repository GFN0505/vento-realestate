import { useQueryClient } from '@tanstack/react-query'
import type { PoDetail } from '@vento/shared'
import { toast } from 'sonner'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { quantityText } from '@/features/projects/costs/boq-words'
import { client } from '@/lib/orpc'
import { invalidateProcurement, poQuery } from './procurement-queries'
import { hasQuantity, minusQuantity } from './quantity-math'
import { ReasonDialog } from './reason-dialog'

/** "The 400 bag not delivered leave committed cost." when the lines share a unit. */
export function closeWords(po: Pick<PoDetail, 'received'>): string {
  const r = po.received
  if (r) {
    const left = minusQuantity(r.of, r.accepted)
    if (hasQuantity(left)) {
      return `The ${quantityText(left)} ${r.unit} not delivered stop counting as committed cost. Raise another PO if you still need them.`
    }
  }
  return "Whatever hasn't been delivered stops counting as committed cost. Raise another PO if you still need it."
}

/** What cancelling takes with it: the waiting request, the rates it added, the request lines. */
export function cancelWords(po: Pick<PoDetail, 'status' | 'waiting' | 'request'>): string {
  const parts = [
    po.status === 'draft'
      ? 'The draft is cancelled.'
      : 'Nothing has arrived, so the whole order is cancelled and no longer counts as committed cost.',
  ]
  if (po.waiting) parts.push('Its approval request is cancelled too.')
  if (po.status !== 'draft') {
    parts.push('The prices it added to the material rates are withdrawn.')
  }
  if (po.request) parts.push(`${po.request.reference}'s items go back to waiting for a PO.`)
  return parts.join(' ')
}

/**
 * Close PO and Cancel PO (plan §9; `?dialog=close|cancel`): a reason of 3–300 characters, then
 * the server's PO replaces the page's. A refusal ("Part of this order has arrived. Close it
 * instead.") stays in the dialog with the reason kept.
 */
export function PoDialogs({
  po,
  dialog,
  onClose,
}: {
  po: PoDetail
  dialog: 'close' | 'cancel' | undefined
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  /** A refusal (it moved on meanwhile): the page reads the PO again, and the dialog keeps the reason. */
  const refused = (error: unknown): never => {
    void queryClient.invalidateQueries({ queryKey: poQuery(po.id).queryKey })
    throw error
  }
  const done = (saved: PoDetail, notice: string) => {
    queryClient.setQueryData(poQuery(saved.id).queryKey, saved)
    invalidateProcurement(queryClient)
    refreshApprovals(queryClient)
    toast.success(notice)
  }
  return (
    <>
      <ReasonDialog
        open={dialog === 'close' && po.can.close}
        onClose={onClose}
        title={`Close ${po.reference}?`}
        confirmLabel="Close PO"
        destructive={false}
        example="10 torn bags not replaced"
        onConfirm={async (reason) =>
          done(
            await client.projects.po.close({ id: po.id, reason }).catch(refused),
            `${po.reference} closed`,
          )
        }
      >
        {closeWords(po)}
      </ReasonDialog>
      <ReasonDialog
        open={dialog === 'cancel' && po.can.cancel}
        onClose={onClose}
        title={`Cancel ${po.reference}?`}
        confirmLabel="Cancel PO"
        example="vendor out of stock"
        onConfirm={async (reason) =>
          done(
            await client.projects.po.cancel({ id: po.id, reason }).catch(refused),
            `${po.reference} cancelled`,
          )
        }
      >
        {cancelWords(po)}
      </ReasonDialog>
    </>
  )
}
