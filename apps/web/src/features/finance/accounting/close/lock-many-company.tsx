import { waitingJournalsText } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { ChevronDownIcon } from 'lucide-react'
import { WaitingList } from './close-notes'
import { lockDeliveriesText, locksSpanText } from './close-words'
import { OpenItems } from './lock-fields'
import { openItemsText } from './overview-words'
import type { ToLock } from './use-lock-many'

/**
 * One company Lock many will lock, with what the single Lock sheet would show for it: its open
 * items with their figures, journals waiting that expire if approved after the lock, and where
 * late deliveries post. Phones start folded (name and open count) so a long list stays short;
 * wider screens start unfolded.
 */
export function LockManyCompany({ item }: { item: ToLock }) {
  const { row, list } = item
  const phone = useMediaQuery(PHONE_QUERY)
  const open = list.items.filter((i) => i.state !== 'done')
  const waiting = list.waiting.length + list.waitingMore
  const spans = list.span.from.slice(0, 7) !== list.span.through.slice(0, 7)
  return (
    <li className="py-1">
      <details open={!phone} className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 rounded-sm py-1.5 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11 max-md:items-center [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-col">
            <span className="font-medium [overflow-wrap:anywhere]">{row.companyName}</span>
            {spans && <span className="text-muted-foreground">{locksSpanText(list.span)}</span>}
          </span>
          <span
            className={
              list.open > 0
                ? 'text-right font-medium text-status-amber-fg tabular-nums'
                : 'text-right text-muted-foreground'
            }
          >
            {openItemsText(list.open)}
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-4 self-center text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="flex flex-col gap-2 pt-1 pb-2">
          {open.length > 0 && <OpenItems items={open} changed={null} />}
          {waiting > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-muted-foreground">{waitingJournalsText(list.span, waiting)}</p>
              <WaitingList checklist={list} />
            </div>
          )}
          <p className="text-muted-foreground">{lockDeliveriesText(list.span)}</p>
        </div>
      </details>
    </li>
  )
}
