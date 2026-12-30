import { Link } from '@tanstack/react-router'
import { type BillRow, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { BILL, Due, Left, linkSearch, totalClass, VoidWaiting } from './bills-row-parts'
import { billBadge } from './bills-words'

/** Phones: one card per bill (vendor and number, the total large, due words, the badge). */
export function BillsCards({ rows, pick = false }: { rows: readonly BillRow[]; pick?: boolean }) {
  return (
    <ul aria-label="Bills" className="flex flex-col gap-2">
      {rows.map((r) => {
        const badge = billBadge(r.status)
        return (
          <li key={r.id}>
            <Link
              to={BILL}
              params={{ billId: r.id }}
              search={linkSearch(r, pick)}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold text-sm">{r.vendor.name}</span>
                  <span className="flex shrink-0 flex-col items-end">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    {r.voidWaiting && <VoidWaiting />}
                  </span>
                </span>
                <span className={cn('text-base', totalClass(r))}>
                  {moneyText(r.total, 'NGN')}
                  <Left row={r} />
                </span>
                <span className="text-xs">
                  <Due row={r} words />
                  <span className="text-muted-foreground tabular-nums">
                    {' · '}
                    {r.number} · {r.invoiceNumber}
                  </span>
                </span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
