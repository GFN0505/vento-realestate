import { useQuery } from '@tanstack/react-query'
import { CircleSlashIcon } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { EndForm } from './end-form'
import type { EndSheetProps } from './end-lazy'
import { END_COPY, endSubtitle, endTitle } from './ending-words'
import { endQuoteQuery } from './use-end'

/**
 * Cancel subscription / Mark as defaulted (board CancelSubscription, Sales slice 7 plan §6), a
 * side sheet at `?sheet=cancel|default`, full screen on phones with the action stuck to the bottom.
 * It reads what ending would do first (received, the refund, what's in the way, what happens).
 * Nothing received ends at once after a confirm; money received goes to Finance, then Owner.
 * Closing with anything typed asks first.
 */
export function EndSubscriptionSheet({ open, s, kind, onClose }: EndSheetProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(open)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      {open && (
        <SheetFrame
          height={height}
          className="sm:w-[min(100vw,560px)]"
          title={endTitle(kind)}
          description={endSubtitle(s)}
          lead={<CircleSlashIcon aria-hidden className="size-5 text-status-rose-fg" />}
          onOpenAutoFocus={startFocus}
          onCloseAutoFocus={(e) => {
            // Back to ⋯ when it's still there (opened from the menu, or by address).
            const more = document.querySelector<HTMLElement>(
              `[aria-label="More actions for ${s.number}"]`,
            )
            if (!more) return
            e.preventDefault()
            more.focus()
          }}
        >
          <Body s={s} kind={kind} guard={guard} onClose={onClose} />
        </SheetFrame>
      )}
    </Sheet>
  )
}

/** The picked reason when it's there; the title while what ending would do loads. */
const REASON = '[role="radio"][data-state="checked"]'

function startFocus(event: Event) {
  event.preventDefault()
  const sheet = event.currentTarget as HTMLElement | null
  ;(
    sheet?.querySelector<HTMLElement>(REASON) ??
    sheet?.querySelector<HTMLElement>('[data-slot="sheet-title"]')
  )?.focus()
}

function Body({ s, kind, guard, onClose }: Omit<EndSheetProps, 'open'> & { guard: Guard }) {
  const quote = useQuery(endQuoteQuery(s.id, kind))
  const data = quote.data
  if (quote.isError && !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-[13px]">
          {END_COPY.quoteError}
        </p>
        <Button
          variant="outline"
          onClick={() => void quote.refetch()}
          disabled={quote.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-11 w-56" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    )
  }
  return <EndForm s={s} kind={kind} data={data} guard={guard} onClose={onClose} />
}
