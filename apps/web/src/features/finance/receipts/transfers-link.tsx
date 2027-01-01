import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { transfersListInput, transfersListQuery } from '../transfers/transfers-queries'

/**
 * Whether Receipts shows its door to Transfers to check, and how many wait there: with
 * `finance.payment_page` and company-level Finance view only. It is the list's own first page,
 * so opening it from here shows at once.
 */
export function useTransfersWaiting(entity: string | undefined): number | null {
  const access = useEffectiveAccess()
  const asked =
    access.features.has('finance.payment_page') &&
    access.projectLimited !== true &&
    can(access.permissions, 'finance', 'view')
  const list = useQuery({ ...transfersListQuery(transfersListInput({ entity })), enabled: asked })
  return asked ? (list.data?.total ?? 0) : null
}

/**
 * Receipts' door to Transfers to check (three ways to get paid B4), beside Unmatched money in:
 * "Transfers to check · 2" while buyers' transfers wait, the plain name otherwise (Received and
 * Not in the bank are there too). `short` on the phone's action bar.
 */
export function TransfersLink({
  waiting,
  short = false,
  className,
}: {
  waiting: number | null
  short?: boolean
  className?: string
}) {
  if (waiting === null) return null
  const n = waiting.toLocaleString('en-NG')
  const name = short ? 'Transfers' : 'Transfers to check'
  return (
    <Link
      to="/finance/transfers-to-check"
      search={(prev) => ({ entity: prev.entity })}
      preload="intent"
      aria-label={
        waiting > 0
          ? `Transfers to check, ${waiting === 1 ? '1 waiting' : `${n} waiting`}`
          : 'Transfers to check'
      }
      className={cn(buttonVariants({ variant: 'outline' }), 'tabular-nums', className)}
    >
      {waiting > 0 ? `${name} · ${n}` : name}
    </Link>
  )
}
