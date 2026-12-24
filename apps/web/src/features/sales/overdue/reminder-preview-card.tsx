import { REMINDER_SKIP_LABELS, type ReminderPreviewItem } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDayMonth } from '@vento/ui/lib/format'
import { MailIcon } from 'lucide-react'
import { REMINDER_COPY } from './reminder-words'

/**
 * One buyer's reminder (plan §6): name and masked email, then the email exactly as it would go,
 * subject and lines, in plain text; or why it's skipped, in plain words ("Paused by finance",
 * "Today's reminder couldn't be sent").
 */
export function ReminderPreviewCard({ item }: { item: ReminderPreviewItem }) {
  return (
    <article
      aria-label={`Reminder to ${item.buyerName}`}
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h3 className="break-words font-semibold text-[14px]">{item.buyerName}</h3>
          <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
            {/* No address: the badge says so, once. */}
            {item.maskedEmail && (
              <>
                <MailIcon aria-hidden className="size-3.5" />
                <span>{item.maskedEmail}</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span>{item.number}</span>
          </p>
        </div>
        {item.skip && <StatusBadge tone="slate">{REMINDER_SKIP_LABELS[item.skip]}</StatusBadge>}
      </header>
      {item.promiseOn && !item.skip && (
        <p className="text-[13px] text-status-amber-fg">
          {REMINDER_COPY.promised(item.buyerName, formatDayMonth(item.promiseOn))}
        </p>
      )}
      {item.subject && !item.skip && (
        <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-[13px] leading-relaxed">
          <p className="font-semibold">{item.subject}</p>
          {item.lines.map((line, i) => (
            // The lines are the message's own order; one may repeat (a blank line), so the index keys it.
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed text, never reordered
            <p key={i} className="whitespace-pre-wrap break-words">
              {line}
            </p>
          ))}
        </div>
      )}
    </article>
  )
}
