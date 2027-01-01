import { Link } from '@tanstack/react-router'
import type { CheckLink, CloseCheck } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { CircleCheckIcon, CircleDotIcon, CircleHelpIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canOpen } from '../journals/source-link'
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
                  {r.purchaseOrderId ? (
                    <Gated kind="purchase_order" fallback={r.label}>
                      <Link
                        to="/purchase-orders/$poId"
                        params={{ poId: r.purchaseOrderId }}
                        preload="intent"
                        className={ROW_LINK}
                      >
                        {r.label}
                      </Link>
                    </Gated>
                  ) : r.subscriptionId ? (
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
                <span className="text-right tabular-nums">
                  {rowAmountText(check, r.amount, r.currency)}
                </span>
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
    case 'bills':
      // To pay is the Bills page's bare address: the open bills 2100 is checked against.
      return (
        <Gated kind="vendor_bill" fallback={null}>
          <Link
            to="/finance/bills/{-$billId}"
            params={{ billId: undefined }}
            search={{ entity: link.entityId }}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </Gated>
      )
    case 'purchase_order':
      // The PO page, where Record bill starts a bill for what's received. An action label
      // someone can't follow is left out rather than shown as words that read like a button.
      return (
        <Gated kind="purchase_order" fallback={null}>
          <Link
            to="/purchase-orders/$poId"
            params={{ poId: link.purchaseOrderId }}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </Gated>
      )
    case 'taxes':
      // Taxes for the company and month (Finance slice 10), for someone who can open it.
      return (
        <TaxesGated>
          <Link
            to="/finance/taxes"
            search={{ entity: link.entityId, month: link.month }}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </TaxesGated>
      )
    case 'unmatched':
      // Unmatched money in for the company (Finance slice 12), on `finance.paystack` or, for
      // bank statement lines, `finance.bank_import` (slice 14).
      return (
        <PaystackGated orStatements>
          <Link
            to="/finance/unmatched"
            search={{ entity: link.entityId }}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </PaystackGated>
      )
    case 'paystack_settlements':
      // The company's Paystack settlements panel on Settings → Integrations, on `finance.paystack`.
      return (
        <PaystackGated>
          <Link
            to="/settings/integrations"
            search={{ entity: link.entityId, panel: 'settlements', company: link.entityId }}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </PaystackGated>
      )
    case 'bank_statement':
      // Finance slice 14: the statement's matching page, on `finance.bank_import`.
      return (
        <StatementsGated>
          <Link
            to="/finance/bank-accounts/statements/$statementId"
            params={{ statementId: link.statementId }}
            search={(prev) => ({ entity: prev.entity })}
            preload="intent"
            className={LINK}
          >
            {children}
          </Link>
        </StatementsGated>
      )
  }
}

/** Paystack's pages are company-level, on `finance.paystack`: without it, the words stand alone. */
function PaystackGated({
  children,
  orStatements = false,
}: {
  children: ReactNode
  /** Unmatched money in is there with bank statement lines too. */
  orStatements?: boolean
}) {
  const access = useEffectiveAccess()
  const paystack = access.features.has('finance.paystack') && access.projectLimited !== true
  const open = paystack || (orStatements && seesStatements(access))
  return <>{open ? children : null}</>
}

/** Bank statements are company-level, on `finance.bank_import`. */
function StatementsGated({ children }: { children: ReactNode }) {
  return <>{seesStatements(useEffectiveAccess()) ? children : null}</>
}

/** Taxes is company-level, on `finance.tax`: without it, the item's words stand alone. */
function TaxesGated({ children }: { children: ReactNode }) {
  const access = useEffectiveAccess()
  const open = access.features.has('finance.tax') && access.projectLimited !== true
  return <>{open ? children : null}</>
}

/** A link only for someone who can open its page (as an entry's source link); else the words. */
function Gated({
  kind,
  fallback,
  children,
}: {
  kind: 'purchase_order' | 'vendor_bill'
  fallback: ReactNode
  children: ReactNode
}) {
  const access = useEffectiveAccess()
  return <>{canOpen(access, kind) ? children : fallback}</>
}
