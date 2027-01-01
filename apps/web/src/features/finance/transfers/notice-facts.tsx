import { Link } from '@tanstack/react-router'
import { dueDateText, moneyText, type TransferNoticeItem } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ProofDownload } from './proof-download'
import { noticeLabel, noticeTone, outcomeText, TRANSFERS_COPY } from './transfers-words'

// 44 px tall on a phone, so a thumb finds it.
const link =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t py-2.5 text-[13px] first:border-t-0">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  )
}

/** What the buyer says they sent (a claim, not money), then its status and what became of it. */
export function NoticeHead({ n }: { n: TransferNoticeItem }) {
  const outcome = outcomeText(n)
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex flex-col gap-0.5">
        <span className="font-medium text-muted-foreground text-xs">{TRANSFERS_COPY.saysSent}</span>
        <span className="font-heading font-semibold text-2xl tabular-nums tracking-[-0.02em]">
          {moneyText(n.amount, n.currency)}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <StatusBadge tone={noticeTone(n)}>{noticeLabel(n)}</StatusBadge>
        {outcome && <span className="text-muted-foreground text-xs tabular-nums">{outcome}</span>}
      </div>
      {n.status === 'not_seen' && n.note && (
        <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
          <span className="font-medium text-foreground">{TRANSFERS_COPY.noteFor}</span> {n.note}
        </p>
      )}
    </div>
  )
}

/**
 * What the buyer told us: the sale, the company, when they sent it and told us, and their bank
 * reference as plain text, labelled as theirs (never a link: it is what they typed).
 */
export function NoticeFacts({ n }: { n: TransferNoticeItem }) {
  return (
    <dl className="flex flex-col">
      <Fact label="Sale">
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: n.subscription.id }}
          preload="intent"
          className={link}
        >
          {n.subscription.number}
        </Link>
        <span className="block font-normal text-muted-foreground text-xs">
          {n.subscription.buyerName} · {n.subscription.unitNumber}, {n.subscription.projectName}
        </span>
      </Fact>
      <Fact label="Company">{n.company.name}</Fact>
      <Fact label={TRANSFERS_COPY.sentOn}>{dueDateText(n.sentOn)}</Fact>
      <Fact label={TRANSFERS_COPY.told}>{formatDate(n.createdAt)}</Fact>
      <Fact
        label={
          <span className="flex flex-col">
            {TRANSFERS_COPY.reference}
            <span className="text-xs">{TRANSFERS_COPY.referenceHint}</span>
          </span>
        }
      >
        {n.bankReference ?? (
          <span className="font-normal text-muted-foreground">{TRANSFERS_COPY.noReference}</span>
        )}
      </Fact>
      {n.receipt && (
        <Fact label="Receipt">
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: n.receipt.id }}
            preload="intent"
            className={link}
          >
            Open {n.receipt.number}
          </Link>
        </Fact>
      )}
    </dl>
  )
}

/** The exact bank details the page showed the buyer, and a warning when they changed. */
export function ShownAccounts({ n }: { n: TransferNoticeItem }) {
  return (
    <section aria-labelledby={`shown-${n.id}`} className="flex flex-col gap-2">
      <h3 id={`shown-${n.id}`} className="font-semibold text-muted-foreground text-xs">
        {TRANSFERS_COPY.shownHeading}
      </h3>
      {n.shownChanged && (
        <p className="flex items-start gap-2 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-2.5 text-[13px] text-status-amber-fg">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {TRANSFERS_COPY.shownChangedLong}
        </p>
      )}
      <ul className="flex flex-col divide-y rounded-[10px] border">
        {n.shown.accounts.map((a) => (
          <li key={`${a.bankName}-${a.accountNumber}`} className="px-3.5 py-2.5 text-[13px]">
            <span className="block font-medium tabular-nums">
              {a.bankName} {a.accountNumber}
            </span>
            <span className="block text-muted-foreground text-xs">{a.accountName}</span>
          </li>
        ))}
      </ul>
      {n.hasFile && <ProofDownload id={n.id} />}
    </section>
  )
}
