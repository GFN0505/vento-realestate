import { Link } from '@tanstack/react-router'
import { CircleCheckIcon, SmartphoneIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { notify } from '@/lib/notify'
import { useOutbox } from '../site-diary/chip/use-outbox'
import { DIARY_TOAST } from '../site-diary/diary-toast'
import type { Owner } from '../site-diary/outbox/types'
import { undoDelivery } from './goods-outbox'

type Props = {
  owner: Owner
  po: { id: string; reference: string }
  clientId: string
  /** The form again, with what was saved. */
  onUndo: () => void
  /** The form again, fresh, for the next lorry. */
  onAnother: () => void
}

const button = 'max-md:h-11'

/**
 * After a delivery is kept on the phone (no signal, or a slow one): where it stands, live from
 * the outbox, with Undo until it starts sending. Replaces the form so nothing reads as unsaved.
 */
export function GoodsSettled({ owner, po, clientId, onUndo, onAnother }: Props) {
  const entries = useOutbox(owner)
  const entry = entries?.find((e) => e.clientId === clientId)
  const sent = entries !== null && entry === undefined
  const refused = entry?.status === 'refused'
  const Icon = sent ? CircleCheckIcon : SmartphoneIcon

  async function undo() {
    if (await undoDelivery(clientId)) onUndo()
    else notify((toast) => toast("It's already sending, so it can't be undone here.", DIARY_TOAST))
  }

  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-4 rounded-[14px] border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden
          className={sent ? 'size-6 shrink-0 text-status-emerald' : 'size-6 shrink-0 text-brand'}
        />
        <div className="flex flex-col gap-1">
          <h2 className="font-heading font-semibold text-base">
            {sent
              ? 'Delivery sent'
              : refused
                ? "Delivery wasn't sent"
                : 'Delivery saved on this phone'}
          </h2>
          <p className="text-pretty text-muted-foreground text-sm">
            {sent
              ? `It's on ${po.reference} now.`
              : refused
                ? entry?.refusal?.message
                : 'It sends when you have signal. You can close Vento Real Estate meanwhile.'}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {refused ? (
          <Button asChild className={button}>
            <Link to="/goods/new" search={{ po: po.id, from: clientId }} replace>
              Edit and send again
            </Link>
          </Button>
        ) : (
          <Button className={button} onClick={onAnother}>
            Receive another delivery
          </Button>
        )}
        <Button asChild variant="outline" className={button}>
          <Link to="/purchase-orders/$poId" params={{ poId: po.id }}>
            Back to {po.reference}
          </Link>
        </Button>
        <Button asChild variant="outline" className={button}>
          <Link to="/">Home</Link>
        </Button>
        {entry?.status === 'waiting' && (
          <Button variant="ghost" className={button} onClick={() => void undo()}>
            Undo
          </Button>
        )}
      </div>
    </section>
  )
}
