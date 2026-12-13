import { Link } from '@tanstack/react-router'
import { Decimal, moneyText, type ReceiptDetail } from '@vento/shared'
import { ShieldAlertIcon, ShieldCheckIcon, Undo2Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import { StatusBadge } from '@/components/status-badge'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { INSTALMENT_TONES } from '@/features/payments/schedule-table'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  appliedStatus,
  fxLine,
  heldLine,
  receivedLine,
  reversalReason,
  reversedLine,
} from './receipt-words'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-muted-foreground text-xs sm:w-32 sm:text-[13px]">{label}</dt>
      <dd className="min-w-0 text-[13px] tabular-nums">{children}</dd>
    </div>
  )
}

/** Receipt (board ReceiptDetail): amount, how and when it came, company, who recorded it. */
export function ReceiptFacts({ r }: { r: ReceiptDetail }) {
  const fx = fxLine(r)
  return (
    <section aria-labelledby="receipt-facts" className={CARD}>
      <h2 id="receipt-facts" className={CARD_TITLE}>
        Receipt
      </h2>
      <dl className="flex flex-col gap-2.5">
        <Fact label="Amount">
          <span className="font-semibold">{moneyText(r.amount, r.currency)}</span>
          {fx && <span className="block text-muted-foreground text-xs">{fx}</span>}
        </Fact>
        <Fact label="Received">{receivedLine(r).replace(/^Received /, '')}</Fact>
        <Fact label="Company">{r.entityName}</Fact>
        <Fact label="Subscription">
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: r.subscriptionId }}
            preload="intent"
            className="rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            {r.subscriptionNumber}
          </Link>
          <span className="text-muted-foreground">
            {' · '}
            {r.buyerName} · {r.projectName} {r.unitNumber}
          </span>
        </Fact>
        <Fact label="Recorded by">
          {r.recordedByName}
          <span className="text-muted-foreground"> · {formatDate(r.recordedAt)}</span>
        </Fact>
        {r.note && <Fact label="Note">{r.note}</Fact>}
        {r.duplicateOf && (
          <Fact label="Same reference">
            Recorded anyway beside{' '}
            <Link
              to="/finance/receipts/{-$receiptId}"
              params={{ receiptId: r.duplicateOf.id }}
              className="rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              {r.duplicateOf.number}
            </Link>
          </Fact>
        )}
      </dl>
    </section>
  )
}

/** Applied to: each row this receipt paid, what it took, and the row's status now. */
export function AppliedCard({ r }: { r: ReceiptDetail }) {
  const credit = new Decimal(r.credit).gt(0)
  const reversed = r.status === 'reversed'
  return (
    <section aria-labelledby="receipt-applied" className={CARD}>
      <h2 id="receipt-applied" className={CARD_TITLE}>
        Applied to
      </h2>
      {reversed && (
        <p className="text-[13px] text-muted-foreground">
          Reversed: these no longer count. Nothing was deleted.
        </p>
      )}
      {r.appliedTo.length === 0 && !credit ? (
        <p className="text-[13px] text-muted-foreground">Nothing was applied.</p>
      ) : (
        <ul className={cn('flex flex-col divide-y', reversed && 'opacity-70')}>
          {r.appliedTo.map((a) => (
            <li key={a.scheduleRowId} className="flex items-center gap-3 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-medium">{a.label}</span>
              {!reversed && (
                <StatusBadge tone={INSTALMENT_TONES[a.status]}>
                  {appliedStatus(a.status)}
                </StatusBadge>
              )}
              <span
                className={cn(
                  'w-32 shrink-0 text-right font-medium tabular-nums',
                  reversed && 'line-through',
                )}
              >
                {moneyText(a.amount, r.currency)}
              </span>
            </li>
          ))}
          {credit && (
            <li className="flex items-center gap-3 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1 font-medium">Kept as credit</span>
              <span
                className={cn(
                  'w-32 shrink-0 text-right font-medium tabular-nums',
                  reversed && 'line-through',
                )}
              >
                {moneyText(r.credit, r.currency)}
              </span>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

/** Held for AML review (amber) until cleared; then who cleared it, with their note. */
export function HeldNote({ r, action }: { r: ReceiptDetail; action?: ReactNode }) {
  if (!r.held || r.status === 'reversed') return null
  const cleared = r.held.clearedAt !== null
  return (
    <section
      aria-label="AML review"
      className={cn(
        'flex flex-wrap items-start gap-x-4 gap-y-2.5 rounded-[12px] border px-3.5 py-3',
        cleared ? 'bg-card' : 'border-status-amber-border bg-status-amber-bg',
      )}
    >
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        {cleared ? (
          <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-emerald-fg" />
        ) : (
          <ShieldAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        )}
        <p className="min-w-0 text-[13px] leading-snug">
          <span className={cn('font-semibold', !cleared && 'text-status-amber-fg')}>
            {cleared ? heldLine(r.held) : 'Held for AML review'}
          </span>
          <br />
          <span className="text-muted-foreground text-xs">
            {cleared
              ? [
                  r.held.clearNote && `“${r.held.clearNote}”`,
                  r.held.noOtherClearer && 'No one else could clear',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : `${heldLine(r.held)} · it counts on the balance; the receipt goes out once someone else clears it.`}
          </span>
        </p>
      </div>
      {action}
    </section>
  )
}

/** Reversed (rose): when, who approved, and why. */
export function ReversedNote({ r }: { r: ReceiptDetail }) {
  if (!r.reversal) return null
  return (
    <section
      aria-label="Reversal"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3"
    >
      <Undo2Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <p className="min-w-0 text-[13px] leading-snug">
        <span className="font-semibold text-status-rose-fg">{reversedLine(r.reversal)}</span>
        <br />
        <span className="text-muted-foreground text-xs">
          {reversalReason(r.reversal)} · asked by {r.reversal.requestedByName}
        </span>
      </p>
    </section>
  )
}
