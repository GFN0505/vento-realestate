import type { PoDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { TimelineItem, type TimelineMark } from '@/components/timeline-item'

type Event = {
  key: string
  mark: TimelineMark
  title: string
  meta?: string
  detail?: string
  at: string
}

/**
 * What happened to the PO, newest first (board PODetail, History), from the PO itself: drafted,
 * the last decision that sent it back, each approval (or "No approval needed"), then closed or
 * cancelled. The full trail with every edit stays in the project's Activity and the audit log.
 */
export function poEvents(po: PoDetail): Event[] {
  const events: Event[] = [
    {
      key: 'drafted',
      mark: 'event',
      title: `Drafted by ${po.createdBy.name}`,
      detail: po.request ? `From ${po.request.reference}` : undefined,
      at: '',
    },
  ]
  const d = po.lastDecision
  if (d) {
    const by = d.by ? ` by ${d.by}` : ''
    const title =
      d.outcome === 'rejected'
        ? `Rejected${by}`
        : d.outcome === 'expired'
          ? 'Approval request expired'
          : `Approval request cancelled${by}`
    events.push({
      key: 'decision',
      mark: d.outcome === 'rejected' ? 'rejected' : 'event',
      title,
      detail: d.comment ? `“${d.comment}”` : undefined,
      meta: formatDate(d.at),
      at: d.at,
    })
  }
  if (po.approvalBasis === 'no_rule' && po.approvedAt) {
    events.push({
      key: 'issued',
      mark: 'done',
      title: 'Issued: no approval needed at this amount',
      meta: formatDate(po.approvedAt),
      at: po.approvedAt,
    })
  }
  for (const [i, a] of po.approvedBy.entries()) {
    events.push({
      key: `approved-${i}`,
      mark: 'done',
      title: `Approved by ${a.name}`,
      meta: formatDate(a.at),
      at: a.at,
    })
  }
  if (po.waiting) {
    events.push({
      key: 'waiting',
      mark: 'now',
      title: `Waiting for ${po.waiting.waitingOn}`,
      at: '9999',
    })
  }
  for (const [key, ended] of [
    ['closed', po.closed],
    ['cancelled', po.cancelled],
  ] as const) {
    if (!ended) continue
    events.push({
      key,
      mark: key === 'cancelled' ? 'rejected' : 'event',
      title: `${key === 'closed' ? 'Closed' : 'Cancelled'} by ${ended.by.name}`,
      detail: `“${ended.reason}”`,
      meta: formatDate(ended.at),
      at: ended.at,
    })
  }
  // Newest first; the draft (no time of its own) stays at the bottom.
  return events.sort((a, b) => b.at.localeCompare(a.at))
}

export function PoHistory({ po }: { po: PoDetail }) {
  const events = poEvents(po)
  return (
    <section aria-labelledby="po-history" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="po-history"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        History
      </h2>
      <ol className="flex flex-col px-4 py-4 sm:px-5">
        {events.map((e, i) => (
          <TimelineItem
            key={e.key}
            mark={e.mark}
            title={e.title}
            meta={e.meta}
            detail={e.detail}
            spoken={[e.title, e.detail, e.meta].filter(Boolean).join(', ')}
            last={i === events.length - 1}
          />
        ))}
      </ol>
    </section>
  )
}
