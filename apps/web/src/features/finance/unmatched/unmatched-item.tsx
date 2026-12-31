import { useQuery } from '@tanstack/react-query'
import type { UnmatchedItem as Item } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { type ReactNode, useRef } from 'react'
import { UnmatchedFacts } from './unmatched-facts'
import { unmatchedItemQuery } from './unmatched-queries'
import { itemTitle, UNMATCHED_COPY } from './unmatched-words'

/** Reads one payment and hands it on; loading, a failure and a payment that's gone say so. */
function useItem(id: string | undefined) {
  return useQuery({ ...unmatchedItemQuery(id ?? ''), enabled: id !== undefined })
}

function Body({ query }: { query: ReturnType<typeof useItem> }): ReactNode {
  if (query.data) return <UnmatchedFacts item={query.data} />
  if (query.isError) {
    if (isNotFound(query.error)) {
      return <p className="text-[13px] text-muted-foreground">{UNMATCHED_COPY.itemGone}</p>
    }
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          {UNMATCHED_COPY.itemError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  return <BodySkeleton />
}

function BodySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-5 w-32 rounded-full" />
      <Skeleton className="h-16 w-full" />
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-4 w-full" />
      ))}
    </div>
  )
}

const title = (item: Item | undefined) => (item ? itemTitle(item) : UNMATCHED_COPY.title)

/**
 * Wide screens (board UnmatchedReceipts' right-hand card): the picked payment beside the list.
 * `pending` while the list loads, so the column is there from the first frame.
 */
export function UnmatchedPanel({
  id,
  pending = false,
}: {
  id: string | undefined
  pending?: boolean
}) {
  const query = useItem(id)
  return (
    <section
      aria-labelledby="unmatched-item"
      aria-busy={query.isFetching || undefined}
      className="sticky top-4 flex flex-col overflow-hidden rounded-[10px] border bg-card"
    >
      <h2
        id="unmatched-item"
        className="border-b px-5 py-3.5 font-heading font-semibold text-[15px] tabular-nums"
      >
        {id ? title(query.data) : UNMATCHED_COPY.title}
      </h2>
      <div aria-live="polite" className="px-5 py-4">
        {id ? (
          <Body query={query} />
        ) : pending ? (
          <BodySkeleton />
        ) : (
          <p className="text-[13px] text-muted-foreground">{UNMATCHED_COPY.pick}</p>
        )}
      </div>
    </section>
  )
}

/** Phones and tablets (board UnmatchedMobile): the payment over the page, Back closes it. */
export function UnmatchedSheet({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const query = useItem(id)
  // Opened from the address, not a Radix trigger: on close, focus goes back to its row by hand.
  const last = useRef(id)
  if (id) last.current = id
  return (
    <Sheet open={id !== undefined} onOpenChange={(open) => !open && onClose()}>
      <SheetFrame
        onCloseAutoFocus={(event) => {
          const row = document.querySelector<HTMLElement>(`[data-unmatched-id="${last.current}"]`)
          if (!row) return
          event.preventDefault()
          row.focus()
        }}
        title={<span className="tabular-nums">{title(query.data)}</span>}
        footer={
          <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
            {UNMATCHED_COPY.close}
          </Button>
        }
      >
        <Body query={query} />
      </SheetFrame>
    </Sheet>
  )
}
