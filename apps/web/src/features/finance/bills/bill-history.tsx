import type { Bill, BillEvent } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { TimelineItem, type TimelineMark } from '@/components/timeline-item'

const WORDS: Readonly<Record<BillEvent['kind'], { title: string; mark: TimelineMark }>> = {
  created: { title: 'Recorded by', mark: 'event' },
  updated: { title: 'Changed by', mark: 'event' },
  sent: { title: 'Sent for approval by', mark: 'event' },
  sent_back: { title: 'Sent back by', mark: 'rejected' },
  approved: { title: 'Approved by', mark: 'done' },
  void_asked: { title: 'Void requested by', mark: 'event' },
  void_ended: { title: 'Void request closed by', mark: 'rejected' },
  voided: { title: 'Voided by', mark: 'rejected' },
  // Slice 9 PR 2: the API's payment row; PR 4 shows its amount.
  payment_recorded: { title: 'Payment recorded by', mark: 'done' },
  // Slice 9 PR 3 (decision 0084): the reversal's rows, titles only until PR 4.
  payment_reversal_asked: { title: 'Payment reversal requested by', mark: 'event' },
  payment_reversed: { title: 'Payment reversed by', mark: 'rejected' },
  payment_reversal_ended: { title: 'Payment reversal request closed by', mark: 'rejected' },
}

/** The system (an asker who left, a timeout) is no one to name. */
const SYSTEM = 'System'

/** A void request's ending (decision 0082) reads as how it ended; older rows lack `ended`. */
function titleOf(e: BillEvent): string {
  if (e.kind !== 'void_ended' || !e.ended) return `${WORDS[e.kind].title} ${e.by}`
  if (e.ended === 'rejected') return `Void rejected by ${e.by}`
  if (e.ended === 'expired') return 'Void request expired'
  return e.by === SYSTEM ? 'Void request cancelled' : `Void request cancelled by ${e.by}`
}

/**
 * What happened to the bill, newest first (board VendorBill's detail archetype): recorded,
 * changed, sent, sent back, approved, a void requested and how it ended, voided, with each one's
 * words. While it or its void waits, who it waits for leads.
 */
export function BillHistory({ bill }: { bill: Bill }) {
  const events = [...bill.history].sort((a, b) => b.at.localeCompare(a.at))
  return (
    <section aria-labelledby="bill-history" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="bill-history"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        History
      </h2>
      <ol className="flex flex-col px-4 py-4 sm:px-5">
        {bill.voidWaiting && (
          <TimelineItem
            mark="now"
            title={`Void waiting for ${bill.voidWaiting.waitingFor ?? 'approval'}`}
            spoken={`Void waiting for ${bill.voidWaiting.waitingFor ?? 'approval'}`}
            last={events.length === 0}
          />
        )}
        {bill.waiting && (
          <TimelineItem
            mark="now"
            title={`Waiting for ${bill.waitingFor ?? 'approval'}`}
            spoken={`Waiting for ${bill.waitingFor ?? 'approval'}`}
            last={events.length === 0}
          />
        )}
        {events.map((e, i) => {
          const w = WORDS[e.kind]
          const title = titleOf(e)
          const detail = e.note ? (e.note.startsWith('“') ? e.note : `“${e.note}”`) : undefined
          const meta = formatDate(e.at)
          return (
            <TimelineItem
              key={`${e.kind}-${e.at}-${e.by}-${e.ended ?? ''}`}
              mark={w.mark}
              title={title}
              meta={meta}
              detail={detail}
              spoken={[title, detail, meta].filter(Boolean).join(', ')}
              last={i === events.length - 1}
            />
          )
        })}
      </ol>
    </section>
  )
}
