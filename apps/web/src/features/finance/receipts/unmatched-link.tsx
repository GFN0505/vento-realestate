import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { unmatchedListInput, unmatchedListQuery } from '../unmatched/unmatched-queries'

/**
 * How many payments wait in Unmatched money in for the top bar's company, or 0. Read only with
 * `finance.paystack` and company-level Finance view; it is the queue's own first page, so
 * opening it from here shows at once.
 */
export function useUnmatchedCount(entity: string | undefined): number {
  const access = useEffectiveAccess()
  const asked =
    access.features.has('finance.paystack') &&
    access.projectLimited !== true &&
    can(access.permissions, 'finance', 'view')
  const list = useQuery({ ...unmatchedListQuery(unmatchedListInput({ entity })), enabled: asked })
  return asked ? (list.data?.total ?? 0) : 0
}

/**
 * Receipts' door to Unmatched money in (board Receipts' header, "Unmatched · 3"): an outline
 * button with the count, only while something waits there. `short` on the phone's action bar.
 */
export function UnmatchedLink({
  count,
  short = false,
  className,
}: {
  count: number
  short?: boolean
  className?: string
}) {
  if (count === 0) return null
  const n = count.toLocaleString('en-NG')
  return (
    <Link
      to="/finance/unmatched"
      search={(prev) => ({ entity: prev.entity })}
      preload="intent"
      aria-label={`Unmatched money in, ${count === 1 ? '1 payment' : `${n} payments`}`}
      className={cn(buttonVariants({ variant: 'outline' }), 'tabular-nums', className)}
    >
      {short ? 'Unmatched' : 'Unmatched money in'} · {n}
    </Link>
  )
}
