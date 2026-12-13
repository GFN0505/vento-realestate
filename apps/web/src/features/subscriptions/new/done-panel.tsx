import { Link } from '@tanstack/react-router'
import {
  type CreateSubscriptionOutput,
  type Currency,
  dueDateText,
  moneyText,
  type SubscriptionDraft,
} from '@vento/shared'
import { CircleCheckIcon, Clock3Icon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { canShareFiles } from '@/lib/pdf-share'
import { useLetterActions } from '../detail/use-letter-actions'

type Props = {
  out: CreateSubscriptionOutput
  d: SubscriptionDraft
  deposit: string | null
  currency: Currency
  onClose: () => void
}

/**
 * Done (spec *Done*): "SUB-0142 created. A-14 is reserved for Adaeze Okonkwo until 14 Dec. The
 * deposit of ₦25,500,000.00 is due by then." → **Open subscription**, **Share letter of offer**.
 * Sent for approval: who decides and that the unit is held meanwhile.
 */
export function DonePanel({ out, d, deposit, currency, onClose }: Props) {
  const id = out.status === 'created' ? out.subscription.id : ''
  const letters = useLetterActions(
    id,
    `Letter of offer · ${d.unit.number} · ${d.buyer?.name ?? ''}`,
  )
  if (out.status === 'pending_approval') {
    return (
      <div role="status" className="flex flex-col items-start gap-3">
        <Clock3Icon aria-hidden className="size-8 text-status-amber" />
        <h3 className="font-heading font-semibold text-lg">{out.notice}</h3>
        <p className="text-[13px] text-muted-foreground">
          {d.unit.number} stays held for {d.buyer?.name} while {out.waitingOn} decides. The
          subscription is created the moment it's approved.
        </p>
        <Button onClick={onClose} className="max-md:h-11 max-md:w-full">
          Done
        </Button>
      </div>
    )
  }
  const s = out.subscription
  const until = dueDateText(s.offerValidUntil).replace(/ \d{4}$/, '')
  return (
    <div role="status" className="flex flex-col items-start gap-3">
      <CircleCheckIcon aria-hidden className="size-8 text-status-emerald" />
      <h3 className="font-heading font-semibold text-lg">{s.number} created</h3>
      <p className="text-[13px] text-muted-foreground">
        {s.unit.number} is reserved for {s.buyer.name} until {until}.
        {deposit && ` The deposit of ${moneyText(deposit, currency)} is due by then.`}
      </p>
      {out.letter.emailed === 'sent' && (
        <p className="text-[13px] text-muted-foreground">
          Letter of offer {out.letter.number} emailed.
        </p>
      )}
      {out.letter.emailed === 'failed' && (
        <p role="alert" className="text-[13px] text-destructive">
          The letter wasn't emailed. Share it or try again.
        </p>
      )}
      <div className="flex w-full flex-wrap gap-2">
        <Button asChild variant="outline" className="max-md:h-11 max-md:flex-1">
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: s.id }}
            search={{}}
          >
            Open subscription
          </Link>
        </Button>
        <Button
          onClick={() => void (canShareFiles() ? letters.share(1) : letters.download(1))}
          disabled={letters.busy !== null}
          aria-busy={letters.busy !== null || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {letters.busy ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <Share2Icon aria-hidden />
          )}
          Share letter of offer
        </Button>
      </div>
    </div>
  )
}
