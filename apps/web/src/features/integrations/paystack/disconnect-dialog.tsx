import type { PaystackCompanyCard } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import type { RefObject } from 'react'
import type { PaystackActions } from './use-paystack-actions'

// Radix would focus the menu item that opened it, gone with the menu: Integrations puts focus
// back itself (on ⋯, then on Connect again once disconnected).
const NOWHERE = { current: null } satisfies RefObject<HTMLElement | null>

type Props = {
  open: boolean
  card: PaystackCompanyCard | null
  actions: PaystackActions
  onClose: () => void
  /** Disconnected: focus moves to **Connect again** once the card says so. */
  onDisconnected: (entityId: string) => void
}

/**
 * Disconnect (Finance edit; no approval, spec): what stops and what keeps working, then
 * **Disconnect Paystack**. Buyers' accounts stay with Paystack, so money still paid in is kept.
 */
export function DisconnectDialog({ open, card, actions, onClose, onDisconnected }: Props) {
  const c = card?.connection
  const pending = actions.pending?.kind === 'disconnect'
  return (
    <ConfirmDialog
      open={open && !!c}
      onOpenChange={(next) => !next && onClose()}
      title={`Disconnect Paystack for ${card?.entity.name ?? 'this company'}?`}
      confirmLabel="Disconnect Paystack"
      destructive
      pending={pending}
      returnFocus={NOWHERE}
      onConfirm={() => {
        if (!c || !card) return
        const entityId = card.entity.id
        void actions.disconnect(c.id, c.version).then((done) => {
          if (!done) return
          onDisconnected(entityId)
          onClose()
        })
      }}
    >
      New buyers stop getting their own account, and new letters and statements stop showing them.
      Accounts buyers already have keep working, and payments into them are still kept.
    </ConfirmDialog>
  )
}
