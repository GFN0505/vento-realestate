import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDayMonth } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon, PackageOpenIcon } from 'lucide-react'
import type { SetupPo } from './goods-values'

/** "Deliver by 5 Dec", amber when it's today, rose once it's past. */
function dueWords(deliverBy: string, today: string) {
  const text = `Deliver by ${formatDayMonth(deliverBy)}`
  if (deliverBy < today) return { text, tone: 'text-status-rose-fg' }
  if (deliverBy === today) return { text: 'Deliver by today', tone: 'text-status-amber-fg' }
  return { text, tone: 'text-muted-foreground' }
}

/**
 * Receive goods without a PO in the link (plan §9): the open POs kept on the phone, so the
 * storekeeper picks the one the lorry brought, with or without signal.
 */
export function PoPicker({ pos, today }: { pos: readonly SetupPo[]; today: string }) {
  const online = useOnline()
  if (pos.length === 0) {
    return (
      <EmptyState
        icon={PackageOpenIcon}
        action={
          online && (
            <Button asChild variant="outline" className="max-md:h-11">
              <Link to="/projects">Go to Projects</Link>
            </Button>
          )
        }
      >
        No purchase orders are waiting for deliveries. Goods are received against an approved PO on
        a project you can access.
      </EmptyState>
    )
  }
  return (
    <section aria-labelledby="goods-pick" className="flex flex-col gap-3">
      <h2 id="goods-pick" className="font-heading font-semibold text-base">
        Which purchase order is this delivery for?
      </h2>
      <ul className="divide-y overflow-hidden rounded-[14px] border bg-card">
        {pos.map((po) => {
          const due = dueWords(po.deliverBy, today)
          return (
            <li key={po.id}>
              <Link
                to="/goods/new"
                search={{ po: po.id }}
                className="flex min-h-14 items-center gap-3 px-4 py-3 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold text-sm">
                    {po.reference} · {po.vendorName}
                  </span>
                  <span className="truncate text-muted-foreground text-xs">
                    {po.project.name} ·{' '}
                    <span className={cn('font-medium', due.tone)}>{due.text}</span>
                  </span>
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
