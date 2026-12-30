import { Link } from '@tanstack/react-router'
import { type Bill, type BillPayment, moneyText } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, Undo2Icon } from 'lucide-react'
import { TimelineItem } from '@/components/timeline-item'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { AfterPaymentTax, hasTaxSteps, PaymentTaxLine, remittedRefusal } from './bill-remittance'
import { afterPaymentText, PAY_COPY, paymentLine, whtGroups } from './pay-words'
import { ReversalEndedLine, ReversalWaiting, ReversedLine } from './payment-reversal-note'

const link =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

type Props = {
  bill: Bill
  /** Accounting view: the entry opens in Journals. */
  canSeeBooks: boolean
  /** ⋯ Reverse payment, or null without Finance edit. */
  onReverse: ((paymentId: string) => void) | null
}

/**
 * Payments (no board: the bill page's cards, plan §7): each payment newest first with its day,
 * account and reference, what it settled, the WHT per line and who it's owed to, what left the
 * bank, its entry and who recorded it. ⋯ **Reverse payment** for Finance edit. A reversal
 * waiting, made or ended unapproved shows under its payment; a reversed one is struck through.
 */
export function BillPayments({ bill, canSeeBooks, onReverse }: Props) {
  if (bill.payments.length === 0) return null
  const payments = [...bill.payments].sort((a, b) => b.paidOn.localeCompare(a.paidOn))
  return (
    <section aria-labelledby="bill-payments" className={CARD}>
      <h2 id="bill-payments" className={CARD_TITLE}>
        {PAY_COPY.payments}
      </h2>
      <ul className="flex flex-col divide-y">
        {payments.map((p) => (
          <Payment
            key={p.id}
            payment={p}
            entityId={bill.entityId}
            canSeeBooks={canSeeBooks}
            onReverse={onReverse && !p.reversal ? () => onReverse(p.id) : null}
          />
        ))}
      </ul>
    </section>
  )
}

function Payment({
  payment: p,
  entityId,
  canSeeBooks,
  onReverse,
}: {
  payment: BillPayment
  entityId: string
  canSeeBooks: boolean
  onReverse: (() => void) | null
}) {
  const reversed = p.reversal?.state === 'reversed'
  const day = formatDate(p.paidOn)
  const groups = whtGroups(p.whtLines)
  const struck = reversed && 'text-muted-foreground line-through'
  // Decision 0085: a payment whose WHT is remitted can't be reversed; ⋯ says why instead.
  const refusal = remittedRefusal(p)
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 text-[13px]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className={cn('font-semibold tabular-nums', struck)}>
            {moneyText(p.settled, 'NGN')} settled
          </p>
          <p className="text-muted-foreground text-xs tabular-nums">{paymentLine(p, day)}</p>
        </div>
        {onReverse && (
          <DropdownMenu>
            <DropdownMenuTrigger
              data-payment-more={p.id}
              aria-label={`More actions for the ${day} payment`}
              className={cn(menuTrigger, 'max-md:size-11')}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44 max-w-80">
              <DropdownMenuItem
                // Focusable while refused, so its reason is read: selecting it does nothing.
                onSelect={(event) => {
                  if (refusal) event.preventDefault()
                  else onReverse()
                }}
                aria-disabled={refusal !== null || undefined}
                aria-describedby={refusal ? `refusal-${p.id}` : undefined}
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:min-h-11"
              >
                <Undo2Icon aria-hidden />
                {PAY_COPY.reverse}
              </DropdownMenuItem>
              {refusal && (
                <p
                  id={`refusal-${p.id}`}
                  className="text-pretty px-2 pt-1 pb-2 text-muted-foreground text-xs"
                >
                  {refusal}
                </p>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {groups.length > 0 && (
        <ul className={cn('flex flex-col gap-0.5 text-muted-foreground tabular-nums', struck)}>
          {groups.map((g) => (
            <li key={g.key} className="text-pretty">
              {g.text}
              {g.to && ` ${g.to}`}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground tabular-nums">
        <span className={cn('font-medium text-foreground', struck)}>
          {moneyText(p.bank, 'NGN')} from the bank
        </span>
        {p.entry && (
          <>
            {' · '}
            {canSeeBooks ? (
              <Link
                to="/finance/accounting/journals/{-$entryId}"
                params={{ entryId: p.entry.id }}
                search={{ entity: entityId }}
                preload="intent"
                className={link}
              >
                {p.entry.number}
              </Link>
            ) : (
              p.entry.number
            )}
          </>
        )}
        {' · '}by {p.recordedBy}
      </p>
      <PaymentTaxLine payment={p} />
      {p.reversal?.state === 'waiting' && (
        <ReversalWaiting paymentId={p.id} reversal={p.reversal} />
      )}
      {p.reversal?.state === 'reversed' && <ReversedLine reversal={p.reversal} />}
      {!p.reversal && p.reversalEnded && <ReversalEndedLine ended={p.reversalEnded} />}
    </li>
  )
}

/**
 * After payment (board VendorBill): the WHT kept back and who it's owed to, by the company, then
 * (Finance slice 10) when it's due to the tax office, or its remittance and credit note.
 */
export function BillAfterPayment({ bill }: { bill: Bill }) {
  const after = afterPaymentText(bill.payments, bill.companyName)
  if (!after) return null
  const tax = hasTaxSteps(bill)
  return (
    <section aria-labelledby="bill-after" className={CARD}>
      <h2 id="bill-after" className={CARD_TITLE}>
        {PAY_COPY.afterPayment}
      </h2>
      <ol className="flex flex-col">
        <TimelineItem
          mark="event"
          title={after.title}
          detail={after.detail}
          spoken={`${after.title}, ${after.detail}`}
          last={!tax}
        />
        {tax && <AfterPaymentTax bill={bill} />}
      </ol>
    </section>
  )
}
