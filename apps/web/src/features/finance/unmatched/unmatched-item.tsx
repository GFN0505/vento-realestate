import { useQuery } from '@tanstack/react-query'
import type { UnmatchedItem as Item } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { type ReactNode, useRef } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyMatchArea } from './match-lazy'
import type { MatchAreaProps } from './match-panel'
import { ItemHead, PaystackSaid } from './unmatched-facts'
import { unmatchedItemQuery } from './unmatched-queries'
import { itemTitle, UNMATCHED_COPY } from './unmatched-words'

/** What matching needs from the page: the picked sale, the address and the next payment. */
export type MatchContext = Pick<MatchAreaProps, 'sale' | 'address' | 'nextId'>

/** Reads one payment and hands it on; loading, a failure and a payment that's gone say so. */
function useItem(id: string | undefined) {
  return useQuery({ ...unmatchedItemQuery(id ?? ''), enabled: id !== undefined })
}

/** Finance create works an open payment; everyone else with Finance view reads it. */
function useActionable(item: Item | undefined, match: MatchContext | undefined): boolean {
  const creates = can(useEffectiveAccess().permissions, 'finance', 'create')
  return creates && match !== undefined && item?.status === 'open'
}

function Body({
  query,
  match,
  layout,
}: {
  query: ReturnType<typeof useItem>
  match?: MatchContext
  layout: MatchAreaProps['layout']
}): ReactNode {
  const item = query.data
  const actionable = useActionable(item, match)
  if (item) {
    return (
      <div className="flex flex-1 flex-col gap-5">
        <ItemHead item={item} />
        {actionable && match ? (
          <LazyMatchArea key={item.id} item={item} layout={layout} {...match}>
            <PaystackSaid item={item} />
          </LazyMatchArea>
        ) : (
          <PaystackSaid item={item} />
        )}
      </div>
    )
  }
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
 * Wide screens (board UnmatchedReceipts' right-hand card): the picked payment beside the list,
 * with the match panel for Finance create. `pending` while the list loads, so the column is
 * there from the first frame.
 */
export function UnmatchedPanel({
  id,
  pending = false,
  match,
}: {
  id: string | undefined
  pending?: boolean
  match?: MatchContext
}) {
  const query = useItem(id)
  return (
    <section
      aria-labelledby="unmatched-item"
      aria-busy={query.isFetching || undefined}
      // Below the top bar, and never taller than the window: its body scrolls on its own.
      className="sticky top-[calc(var(--topbar-height)+1rem)] flex max-h-[calc(100dvh-var(--topbar-height)-2rem)] flex-col overflow-hidden rounded-[10px] border bg-card"
    >
      <h2
        id="unmatched-item"
        tabIndex={-1}
        className="border-b px-5 py-3.5 font-heading font-semibold text-[15px] tabular-nums outline-hidden"
      >
        {id ? title(query.data) : UNMATCHED_COPY.title}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        {id ? (
          <Body query={query} match={match} layout="panel" />
        ) : pending ? (
          <BodySkeleton />
        ) : (
          <p className="text-[13px] text-muted-foreground">{UNMATCHED_COPY.pick}</p>
        )}
      </div>
    </section>
  )
}

/**
 * Phones and tablets (board UnmatchedMobile): the payment over the page, Back closes it. An open
 * payment Finance can match keeps **Match and issue receipt** at the bottom, above the keyboard.
 */
export function UnmatchedSheet({
  id,
  onClose,
  match,
}: {
  id: string | undefined
  onClose: () => void
  match?: MatchContext
}) {
  const query = useItem(id)
  const actionable = useActionable(query.data, match)
  const height = useVisualViewportHeight(id !== undefined)
  // Opened from the address, not a Radix trigger: on close, focus goes back to its row by hand.
  const last = useRef(id)
  if (id) last.current = id
  return (
    <Sheet open={id !== undefined} onOpenChange={(open) => !open && onClose()}>
      <SheetFrame
        height={height}
        onCloseAutoFocus={(event) => {
          const row = document.querySelector<HTMLElement>(`[data-unmatched-id="${last.current}"]`)
          if (!row) return
          event.preventDefault()
          row.focus()
        }}
        title={<span className="tabular-nums">{title(query.data)}</span>}
        footer={
          actionable ? undefined : (
            <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
              {UNMATCHED_COPY.close}
            </Button>
          )
        }
      >
        <Body query={query} match={match} layout="sheet" />
      </SheetFrame>
    </Sheet>
  )
}
