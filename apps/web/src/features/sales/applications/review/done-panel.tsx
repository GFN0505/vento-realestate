import { Link } from '@tanstack/react-router'
import type { ApplicationInterest, KycStatus } from '@vento/shared'
import { CircleCheckIcon, FileSignatureIcon, LockIcon, UserIcon } from 'lucide-react'
import { type RefObject, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { doneLine, REVIEW_COPY } from './review-words'

type Props = {
  contactId: string
  name: string
  /** Known just after Accept; on a later visit the buyer's page says it. */
  kycStatus: KycStatus | null
  interest: ApplicationInterest | null
  /** "Accepted by Grace Umeh on 9 Dec 2026". */
  outcome: string | null
  /** Sales create: Reserve and Start subscription are offered. */
  canSell: boolean
  /** Focus lands on the panel when it appears after Accept. */
  focus: boolean
  /** Just accepted with an ID photo: it went to their KYC. */
  scanMoved?: boolean
  onReserve: () => void
  reserveRef: RefObject<HTMLButtonElement | null>
}

/**
 * The done panel (spec J-SAL-11): "Adaeze Okonkwo is a buyer. KYC is waiting for verification."
 * → **Open buyer**, and **Reserve A-14** / **Start subscription** while the unit they named can
 * still be sold. Both are separate, normal actions: Accept never reserves.
 */
export function DonePanel(p: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (p.focus) heading.current?.focus()
  }, [p.focus])
  const unit = p.interest?.sellable && p.interest.unit ? p.interest.unit : null
  return (
    <section
      aria-labelledby="review-done"
      className="flex flex-col gap-3 rounded-[10px] border border-status-emerald-border bg-status-emerald-bg/40 p-4 sm:p-5"
    >
      <h2
        id="review-done"
        ref={heading}
        tabIndex={-1}
        className="flex items-start gap-2 font-heading font-semibold text-[15px] leading-snug outline-hidden"
      >
        <CircleCheckIcon aria-hidden className="mt-0.5 size-4.5 shrink-0 text-status-emerald" />
        <span aria-live="polite">{doneLine(p.name, p.kycStatus)}</span>
      </h2>
      {p.outcome && <p className="text-[13px] text-muted-foreground">{p.outcome}</p>}
      {p.scanMoved && <p className="text-[13px] text-muted-foreground">{REVIEW_COPY.scanMoved}</p>}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button asChild className="max-md:h-11">
          <Link
            to="/contacts/{-$contactId}"
            params={{ contactId: p.contactId }}
            search={{ from: 'buyers' }}
            preload="intent"
          >
            <UserIcon aria-hidden />
            {REVIEW_COPY.openBuyer}
          </Link>
        </Button>
        {unit && p.canSell && (
          <>
            <Button
              ref={p.reserveRef}
              variant="outline"
              onClick={p.onReserve}
              className="max-md:h-11"
            >
              <LockIcon aria-hidden />
              Reserve {unit.number}
            </Button>
            <Button asChild variant="outline" className="max-md:h-11">
              <Link
                to="/sales/subscriptions/{-$subscriptionId}"
                params={{ subscriptionId: undefined }}
                search={(prev) => ({
                  entity: prev.entity,
                  project: prev.project,
                  sheet: 'new',
                  unit: unit.id,
                  buyer: p.contactId,
                  plan: p.interest?.plan?.id,
                })}
              >
                <FileSignatureIcon aria-hidden />
                {REVIEW_COPY.startSubscription}
              </Link>
            </Button>
          </>
        )}
      </div>
    </section>
  )
}
