import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { EmptyState } from '@vento/ui/components/empty-state'
import { uuidParam } from '@vento/ui/lib/search-params'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { TeamPagination } from '@vento/ui/team/pagination'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleCheckIcon, CopyIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { PaidTwiceItem } from './paid-twice-item'
import { PAID_TWICE_COPY } from './paid-twice-words'

const PAGE = 10

export type PaidTwiceSheetProps = { open: boolean; entity: string | undefined; onClose: () => void }

/**
 * Sales that may have been paid twice (`/finance/receipts?sheet=paid-twice`, Finance home's
 * **Check payments**): the open checks, oldest first, each with the two payments side by side
 * and **Mark checked**. In the top bar's company.
 */
export function PaidTwiceSheet({ open, entity, onClose }: PaidTwiceSheetProps) {
  const access = useEffectiveAccess()
  const canCheck = can(access.permissions, 'finance', 'create')
  const height = useVisualViewportHeight(open)
  const [page, setPage] = useState(1)
  const list = useQuery({
    ...orpc.payments.paidTwiceChecks.queryOptions({
      input: { entityId: uuidParam(entity), status: 'open', page, pageSize: PAGE },
      staleTime: 30_000,
      retry: 1,
      placeholderData: keepPreviousData,
    }),
    enabled: open,
  })
  const data = list.data
  // A page emptied by checking its last item steps back one.
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0 && page > 1
  useEffect(() => {
    if (pastEnd) setPage((p) => Math.max(1, p - 1))
  }, [pastEnd])
  // Someone else checked one first: the words outlive its card.
  const [answered, setAnswered] = useState<string | null>(null)
  const toTitle = () =>
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[role="dialog"] [data-slot="sheet-title"]')?.focus(),
    )
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        className="sm:w-[min(100vw,560px)]"
        title={PAID_TWICE_COPY.sheetTitle}
        description={PAID_TWICE_COPY.intro}
        lead={<CopyIcon aria-hidden className="size-5 text-muted-foreground" />}
        // The title first, not the footer's Close: the checks are what the sheet is for.
        onOpenAutoFocus={(event) => event.preventDefault()}
        footer={
          <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
            Close
          </Button>
        }
      >
        {answered && (
          <p role="status" className="rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
            {answered}
          </p>
        )}
        {list.isError && !data ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[13px] text-muted-foreground">
              {PAID_TWICE_COPY.loadError}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void list.refetch()}
              disabled={list.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : !data ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={CircleCheckIcon}>{PAID_TWICE_COPY.empty}</EmptyState>
        ) : (
          <div aria-live="polite" className="flex flex-col gap-3">
            {data.items.map((c) => (
              <PaidTwiceItem
                key={c.id}
                c={c}
                canCheck={canCheck}
                title
                onChecked={toTitle}
                onAnswered={setAnswered}
              />
            ))}
            <TeamPagination page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}
