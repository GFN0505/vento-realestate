import { Link } from '@tanstack/react-router'
import { moneyText, type PaidTwiceRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { PAID_TWICE_COPY, type PairSide, pairOf } from './paid-twice-words'

const link =
  'w-fit rounded-sm font-semibold text-link text-xs tabular-nums underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * The two payments side by side (two columns from 360 px up): what each is, the amount, the day
 * the money arrived, and how it came. Each receipt opens its page (where Reverse is). A buyer's
 * "I've sent it" is a claim, not money: dashed, "Buyer says (not confirmed)", and it opens in
 * Transfers to check.
 */
export function PaidTwicePair({ c }: { c: PaidTwiceRow }) {
  const amount = moneyText(c.amount, c.currency)
  return (
    <ul className="grid grid-cols-2 gap-2">
      {pairOf(c).map((s) => (
        <li
          key={s.key}
          className={cn(
            'flex min-w-0 flex-col gap-0.5 rounded-[10px] border px-3 py-2.5',
            s.receiptId ? 'bg-card' : 'border-dashed bg-transparent',
          )}
        >
          <span className="font-semibold text-muted-foreground text-xs">{s.label}</span>
          <span className="font-semibold text-sm tabular-nums">{amount}</span>
          <span className="text-muted-foreground text-xs tabular-nums">{s.day}</span>
          <span className="text-muted-foreground text-xs">{s.method}</span>
          <SideLink s={s} company={c.company.id} />
        </li>
      ))}
    </ul>
  )
}

function SideLink({ s, company }: { s: PairSide; company: string }) {
  // Transfers to check exists only with the payment page on.
  const transfers = useEffectiveAccess().features.has('finance.payment_page')
  if (s.receiptId)
    return (
      <Link
        to="/finance/receipts/{-$receiptId}"
        params={{ receiptId: s.receiptId }}
        preload="intent"
        className={link}
      >
        {s.what}
      </Link>
    )
  if (s.noticeId && transfers)
    return (
      <Link
        to="/finance/transfers-to-check"
        search={{ entity: company, item: s.noticeId }}
        preload="intent"
        className={link}
      >
        {PAID_TWICE_COPY.openNotice}
      </Link>
    )
  return <span className="font-medium text-xs">{s.what}</span>
}
