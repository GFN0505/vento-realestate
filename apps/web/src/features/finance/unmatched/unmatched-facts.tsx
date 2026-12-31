import { Link } from '@tanstack/react-router'
import type { UnmatchedItem } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { CircleCheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CopyButton } from '@/features/integrations/paystack/copy-button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { canOpenAccounting } from '../accounting/accounting-nav'
import { channelText } from '../paystack-channel'
import {
  closedText,
  fromText,
  leftText,
  matchedText,
  paidAtText,
  rowLabel,
  rowTone,
  UNMATCHED_COPY,
} from './unmatched-words'

// 44 px tall on a phone, so a thumb finds it.
const link =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** Paystack's own words (a payer, a narration) can be long: the label sits above them. */
function Stacked({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t py-2.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t py-2.5 text-[13px] first:border-t-0">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  )
}

/** The receipt it became, for whoever can open receipts (Finance view). */
function ReceiptLink({ id, number }: { id: string; number: string }) {
  return (
    <Link
      to="/finance/receipts/{-$receiptId}"
      params={{ receiptId: id }}
      preload="intent"
      className={link}
    >
      Open {number}
    </Link>
  )
}

/**
 * What became of it, or the note left on it: matched (with its receipt), closed as refunded in
 * Paystack, or left for later. A reopened payment (its receipt reversed) is open again.
 */
function StatusLine({ item }: { item: UnmatchedItem }) {
  if (item.status === 'resolved' && item.resolved) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[10px] border border-status-emerald-border bg-status-emerald-bg px-3.5 py-2.5 text-[13px]">
        <span className="flex items-start gap-2 font-medium">
          <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-emerald-fg" />
          {matchedText(item.resolved)}
        </span>
        <ReceiptLink {...item.resolved.receipt} />
      </div>
    )
  }
  if (item.status === 'dismissed' && item.closed) {
    return (
      <div className="flex flex-col gap-1 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
        <span className="font-medium">{closedText(item.closed)}</span>
        <span className="text-muted-foreground [overflow-wrap:anywhere]">{item.closed.note}</span>
      </div>
    )
  }
  if (!item.left) return null
  return (
    <div className="flex flex-col gap-1 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-2.5 text-[13px]">
      <span className="font-medium">{leftText(item.left)}</span>
      <span className="[overflow-wrap:anywhere]">{item.left.note}</span>
    </div>
  )
}

/** The reason's chip (or what became of it) and what to do now (plan §7 "Detail"). */
export function ItemHead({ item }: { item: UnmatchedItem }) {
  const open = item.status === 'open'
  return (
    <div className="flex flex-col gap-2">
      <StatusBadge tone={rowTone(item)} className="w-fit">
        {rowLabel(item)}
      </StatusBadge>
      <StatusLine item={item} />
      {open && (
        <section
          aria-label={UNMATCHED_COPY.whatToDo}
          className="rounded-[10px] border bg-muted/40 px-3.5 py-3 text-[13px] leading-relaxed"
        >
          {item.whatToDo}
        </section>
      )}
    </div>
  )
}

/**
 * What Paystack said (paid at, channel, reference with **Copy**, payer, narration) and the buyer
 * and sale when known, with its suspense entry for Accounting.
 */
export function PaystackSaid({ item }: { item: UnmatchedItem }) {
  const access = useEffectiveAccess()
  // A buyer's page and a sale's are Sales' own.
  const sales = canViewModule(access, 'sales')
  const journal = item.posted && canOpenAccounting(access) ? item.posted.entryId : null
  return (
    <dl>
      <Fact label="Paid at">{paidAtText(item.paidAt)}</Fact>
      <Fact label="From">{fromText(item.company.name)}</Fact>
      <Fact label="Channel">{channelText(item.channel)}</Fact>
      <Stacked label="Payer">
        {item.payer ?? <span className="text-muted-foreground">{UNMATCHED_COPY.notGiven}</span>}
      </Stacked>
      {item.narration && <Stacked label="Narration">{item.narration}</Stacked>}
      {item.buyer && (
        <Fact label="Buyer">
          {sales ? (
            <Link
              to="/contacts/{-$contactId}"
              params={{ contactId: item.buyer.id }}
              preload="intent"
              className={link}
            >
              {item.buyer.name}
            </Link>
          ) : (
            item.buyer.name
          )}
        </Fact>
      )}
      {item.sale && (
        <Fact label="Sale">
          {sales ? (
            <Link
              to="/sales/subscriptions/{-$subscriptionId}"
              params={{ subscriptionId: item.sale.id }}
              preload="intent"
              className={link}
            >
              {item.sale.number}
            </Link>
          ) : (
            item.sale.number
          )}
        </Fact>
      )}
      {journal && (
        <Fact label="Suspense entry">
          <Link
            to="/finance/accounting/journals/{-$entryId}"
            params={{ entryId: journal }}
            search={{ entity: item.company.id }}
            preload="intent"
            className={link}
          >
            Open journal
          </Link>
        </Fact>
      )}
      <div className="flex flex-col gap-1.5 border-t py-2.5 text-[13px]">
        <dt className="text-muted-foreground">Reference</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs">{item.reference}</code>
          <CopyButton
            text={item.reference}
            done={UNMATCHED_COPY.referenceCopied}
            label={UNMATCHED_COPY.copyReference}
            className="max-md:h-11"
          />
        </dd>
      </div>
    </dl>
  )
}

/** One payment's details: its state, then what Paystack said. */
export function UnmatchedFacts({ item }: { item: UnmatchedItem }) {
  return (
    <div className="flex flex-col gap-4">
      <ItemHead item={item} />
      <PaystackSaid item={item} />
    </div>
  )
}
