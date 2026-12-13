import { Link } from '@tanstack/react-router'
import { Clock3Icon } from 'lucide-react'

/**
 * Offers sent for approval aren't subscriptions yet, so they're not rows: one line above the list
 * says how many wait and opens Approvals (PR 6 review).
 */
export function WaitingApproval({ count }: { count: number }) {
  return (
    <p className="flex items-center gap-2 rounded-[10px] border bg-card px-3.5 py-2.5 text-[13px]">
      <Clock3Icon aria-hidden className="size-4 shrink-0 text-status-amber" />
      <span className="min-w-0 flex-1">
        {count === 1 ? '1 offer is' : `${count} offers are`} waiting for approval.
      </span>
      <Link
        to="/approvals"
        className="shrink-0 rounded-sm font-semibold text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
      >
        Open Approvals
      </Link>
    </p>
  )
}
