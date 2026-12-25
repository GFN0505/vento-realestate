import type { OpeningLine } from '@vento/shared'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { useState } from 'react'
import { toast } from 'sonner'
import type { OpeningActions } from './use-opening-actions'

const UNDO_MS = 8_000

/** The line as typed again, for Undo (a new line in the same place at the end). */
const again = (l: OpeningLine) => ({
  accountId: l.accountId,
  side: l.side,
  amount: l.amount,
  ...(l.fx && { fx: l.fx }),
  ...(l.projectId && { projectId: l.projectId }),
  ...(l.counterpartyEntityId && { counterpartyEntityId: l.counterpartyEntityId }),
  ...(l.memo && { memo: l.memo }),
})

/**
 * **Remove** runs at once with Undo (undo over confirm: nothing has posted). The row dims while the
 * server answers; Undo types the line back.
 */
export function useLineRemoval(actions: OpeningActions) {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  async function remove(l: OpeningLine) {
    setBusy((s) => new Set(s).add(l.id))
    try {
      await actions.removeLine(l.id)
      const words = `${l.code} ${l.accountName} removed`
      toast.success(words, {
        duration: UNDO_MS,
        action: {
          label: 'Undo',
          onClick: () =>
            void actions
              .setLine(again(l))
              .then(() => toast.success(`${l.code} ${l.accountName} put back`))
              .catch(toastApiError),
        },
      })
      setSaid(`${words}. Undo is in the notifications: press Alt+T.`)
    } catch (error) {
      toastApiError(error)
    } finally {
      setBusy((s) => {
        const next = new Set(s)
        next.delete(l.id)
        return next
      })
    }
  }
  return { remove, busy, said }
}
