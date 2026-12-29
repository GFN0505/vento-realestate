import { Link } from '@tanstack/react-router'
import type { CheckLink, CloseCheck } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { CircleCheckIcon, CircleDotIcon, CircleHelpIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CHECK_STATE_TEXT, checkLinkText } from './check-words'
import { rowAmountText } from './lock-words'

const LINK =
  'inline-flex min-h-11 items-center gap-1 rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8 md:py-1'

const ROW_LINK =
  'inline-flex min-h-11 items-center rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0 md:py-1'

const ICON = {
  done: <CircleCheckIcon aria-hidden className="size-[18px] text-status-emerald-fg" />,
  open: <CircleDotIcon aria-hidden className="size-[18px] text-status-amber-fg" />,
  unchecked: <CircleHelpIcon aria-hidden className="size-[18px] text-muted-foreground" />,
} as const

/**
 * One checklist item, worked out and never ticked (decision 0076): its state (an icon and the
 * word for screen readers), title, what was found, up to five of the records behind it, and the
 * link to where it's fixed. Done items are quieter.
 */
export function CheckRow({ check }: { check: CloseCheck }) {
  const done = check.state === 'done'
  return (
    <li className="flex gap-3 px-4 py-3.5 sm:px-5">
      <span className="mt-0.5 shrink-0">{ICON[check.state]}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn('font-semibold text-sm [overflow-wrap:anywhere]', done && 'font-medium')}>
          <span className="sr-only">{CHECK_STATE_TEXT[check.state]}: </span>
          {check.title}
        </p>
        <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{check.detail}</p>
        {check.rows.length > 0 && (
          <ul className="mt-1 flex flex-col gap-0.5 text-[13px]">
            {check.rows.map((r) => (
              <li
                key={`${r.label}-${r.amount}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {r.subscriptionId ? (
                    <Link
                      to="/sales/subscriptions/{-$subscriptionId}"
                      params={{ subscriptionId: r.subscriptionId }}
                      preload="intent"
                      className={ROW_LINK}
                    >
                      {r.label}
                    </Link>
                  ) : (
                    r.label
                  )}
                </span>
                <span className="text-right tabular-nums">{rowAmountText(check, r.amount)}</span>
              </li>
            ))}
            {check.more > 0 && <li className="text-muted-foreground">and {check.more} more</li>}
          </ul>
        )}
        {check.link && (
          <CheckLinkTo link={check.link}>{checkLinkText(check.link, check.state)}</CheckLinkTo>
        )}
      </div>
    </li>
  )
}

/** Where an item is fixed, keeping the company. */
function CheckLinkTo({ link, children }: { link: CheckLink; children: ReactNode }) {
  switch (link.kind) {
    case 'held_receipts':
      return (
        <Link
          to="/finance/receipts/{-$receiptId}"
          params={{ receiptId: undefined }}
          search={{ entity: link.entityId, status: 'held' }}
          preload="intent"
          className={LINK}
        >
          {children}
        </Link>
      )
    case 'account_ledger':
      return (
        <Link
          to="/finance/accounting/ledger"
          search={{ entity: link.entityId, account: link.accountId, from: link.from, to: link.to }}
          preload="intent"
          className={LINK}
        >
          {children}
        </Link>
      )
    case 'between_companies':
      return (
        <Link
          to="/finance/accounting/between-companies"
          search={{ entity: link.entityId, asAt: link.asAt }}
          preload="intent"
          className={LINK}
        >
          {children}
        </Link>
      )
    case 'opening_balances':
      return (
        <Link
          to="/finance/accounting/books/opening"
          search={{ entity: link.entityId }}
          preload="intent"
          className={LINK}
        >
          {children}
        </Link>
      )
    case 'revaluation':
      // The run page for the company and month-end (Finance slice 7); a run there refreshes the
      // checklist, so coming back shows the item done.
      return (
        <Link
          to="/finance/accounting/revaluation"
          search={{ entity: link.entityId, on: link.on }}
          preload="intent"
          className={LINK}
        >
          {children}
        </Link>
      )
  }
}
