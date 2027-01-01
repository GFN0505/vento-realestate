import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { PaidTwiceItem } from './paid-twice-item'

/**
 * On a sale's Payments card (B4): its open Paid twice? checks, each with the two payments side by
 * side and **Mark checked**. Nothing shows while none are open, or it loads or fails (the card's
 * own list is whole without it). Company money: a member limited to projects gets none.
 */
export function PaidTwiceFlag({ subscriptionId }: { subscriptionId: string }) {
  const access = useEffectiveAccess()
  const sees = can(access.permissions, 'finance', 'view') && access.projectLimited !== true
  const checks = useQuery({
    ...orpc.payments.paidTwiceChecks.queryOptions({
      input: { subscriptionId, status: 'open', page: 1, pageSize: 5 },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: sees,
  })
  // Someone else checked one first: the words outlive its card.
  const [answered, setAnswered] = useState<string | null>(null)
  const items = sees ? (checks.data?.items ?? []) : []
  if (items.length === 0 && !answered) return null
  const canCheck = can(access.permissions, 'finance', 'create')
  return (
    <div className="flex flex-col gap-2">
      {answered && (
        <p role="status" className="rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
          {answered}
        </p>
      )}
      {items.map((c) => (
        <PaidTwiceItem
          key={c.id}
          c={c}
          canCheck={canCheck}
          onChecked={toPayments}
          onAnswered={setAnswered}
        />
      ))}
    </div>
  )
}

/** Checked: the card leaves, so focus goes to the Payments card's heading. */
function toPayments() {
  requestAnimationFrame(() => {
    const heading = document.getElementById('payments-card')
    if (!heading) return
    heading.tabIndex = -1
    heading.focus()
  })
}
