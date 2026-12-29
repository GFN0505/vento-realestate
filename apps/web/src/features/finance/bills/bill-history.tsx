import type { Bill, BillEvent } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { TimelineItem, type TimelineMark } from '@/components/timeline-item'

const WORDS: Readonly<Record<BillEvent['kind'], { title: string; mark: TimelineMark }>> = {
  created: { title: 'Recorded by', mark: 'event' },
  updated: { title: 'Changed by', mark: 'event' },
  sent: { title: 'Sent for approval by', mark: 'event' },
  sent_back: { title: 'Sent back by', mark: 'rejected' },
  approved: { title: 'Approved by', mark: 'done' },
  voided: { title: 'Voided by', mark: 'rejected' },
}

/**
 * What happened to the bill, newest first (board VendorBill's detail archetype): recorded,
 * changed, sent, sent back, approved, voided, with each one's words. While it waits, who it waits
 * for leads.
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
          const title = `${w.title} ${e.by}`
          const detail = e.note ? (e.note.startsWith('“') ? e.note : `“${e.note}”`) : undefined
          const meta = formatDate(e.at)
          return (
            <TimelineItem
              key={`${e.kind}-${e.at}`}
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
