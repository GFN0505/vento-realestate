import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ContactHistory, dueDateText } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { NotebookPenIcon, SendIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { preloadLogCall } from '@/features/sales/overdue/log-call-lazy'
import { contactHistoryQuery, invalidateChase } from '@/features/sales/overdue/overdue-queries'
import { preloadSendReminder } from '@/features/sales/overdue/send-reminder-lazy'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { client } from '@/lib/orpc'
import { HISTORY_COPY, historyMeta, historyTitle } from './contact-history-words'

type Item = ContactHistory['items'][number]

type Props = {
  subscriptionId: string
  /** null: not theirs, or the sale can't take one now. */
  onLogCall: (() => void) | null
  onSendReminder: (() => void) | null
  /** Sales edit or Compliance edit (NDPA): erase a call's note. */
  canRemoveNote: boolean
}

/**
 * The sale's *Calls and reminders* (plan §6): the newest 10, calls and reminders together in the
 * order they happened (newest first), the promise while it holds, **Log call** and **Send
 * reminder**. Notes are plain text, shown only to the sales team (the server leaves them out for
 * everyone else).
 */
export function ContactHistoryCard({
  subscriptionId,
  onLogCall,
  onSendReminder,
  canRemoveNote,
}: Props) {
  const online = useOnline()
  const history = useQuery(contactHistoryQuery(subscriptionId))
  const [removing, setRemoving] = useState<string | null>(null)
  const data = history.data
  return (
    <section aria-labelledby="contact-history" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 id="contact-history" className={CARD_TITLE}>
            {HISTORY_COPY.title}
          </h2>
          {data?.promiseOn && (
            <p className="text-[13px] text-status-amber-fg">
              {HISTORY_COPY.promise(dueDateText(data.promiseOn))}
            </p>
          )}
        </div>
        <ChaseButtons onLogCall={onLogCall} onSendReminder={onSendReminder} online={online} />
      </div>
      {history.isError && !data ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {HISTORY_COPY.loadError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void history.refetch()}
            disabled={history.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{HISTORY_COPY.empty}</p>
      ) : (
        <ol aria-label={HISTORY_COPY.title} className="flex flex-col divide-y">
          {data.items.map((item) => (
            <HistoryRow
              key={item.id}
              item={item}
              onRemoveNote={canRemoveNote && online ? setRemoving : null}
            />
          ))}
        </ol>
      )}
      <RemoveNoteDialog callId={removing} onClose={() => setRemoving(null)} />
    </section>
  )
}

/** **Log call** and **Send reminder** in the card's header (on phones the page's chase strip has them too). */
function ChaseButtons({
  onLogCall,
  onSendReminder,
  online,
}: Pick<Props, 'onLogCall' | 'onSendReminder'> & { online: boolean }) {
  if (!onLogCall && !onSendReminder) return null
  return (
    <div className="flex flex-wrap gap-2">
      {onLogCall && (
        <Button
          variant="outline"
          size="sm"
          onClick={onLogCall}
          disabled={!online}
          onPointerEnter={preloadLogCall}
          onFocus={preloadLogCall}
          className="max-md:min-h-11"
        >
          <NotebookPenIcon aria-hidden />
          Log call
        </Button>
      )}
      {onSendReminder && (
        <Button
          variant="outline"
          size="sm"
          onClick={onSendReminder}
          disabled={!online}
          onPointerEnter={preloadSendReminder}
          onFocus={preloadSendReminder}
          className="max-md:min-h-11"
        >
          <SendIcon aria-hidden />
          Send reminder
        </Button>
      )}
    </div>
  )
}

function HistoryRow({
  item,
  onRemoveNote,
}: {
  item: Item
  onRemoveNote: ((callId: string) => void) | null
}) {
  const meta = historyMeta(item)
  const title = historyTitle(item)
  const call = item.kind === 'call' ? item : null
  const failed = item.kind === 'reminder' && (item.status === 'failed' || item.status === 'unknown')
  return (
    <li className="flex flex-col gap-1 py-2.5 text-[13px] first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn('min-w-0 font-medium', failed && 'text-status-rose-fg')}>
          {title.text}
          {title.date && <span className="whitespace-nowrap"> {title.date}</span>}
        </span>
        <span className="shrink-0 whitespace-nowrap text-muted-foreground text-xs tabular-nums">
          {meta}
        </span>
      </div>
      {call?.noteRemoved && (
        <p className="text-muted-foreground italic">{HISTORY_COPY.noteRemoved}</p>
      )}
      {call?.note ? (
        // Plain text, never HTML: whatever was typed shows as typed.
        <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">{call.note}</p>
      ) : (
        call?.hasNote && <p className="text-muted-foreground italic">{HISTORY_COPY.withheld}</p>
      )}
      {call?.hasNote && onRemoveNote && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onRemoveNote(call.id)}
          aria-label={`${HISTORY_COPY.removeNote}: call, ${meta}`}
          className="-ml-2 self-start text-muted-foreground max-md:min-h-11"
        >
          {HISTORY_COPY.removeNote}
        </Button>
      )}
    </li>
  )
}

/** Erasing a note is for good, so it asks once; the call stays. Toast "Note removed". */
function RemoveNoteDialog({ callId, onClose }: { callId: string | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  return (
    <ConfirmDialog
      open={callId !== null}
      onOpenChange={(open) => !open && !pending && onClose()}
      title={HISTORY_COPY.removeTitle}
      confirmLabel={HISTORY_COPY.removeNote}
      destructive
      pending={pending}
      onConfirm={async () => {
        if (!callId || pending) return
        setPending(true)
        try {
          await client.sales.calls.removeNote({ callId })
          invalidateChase(queryClient)
          toast.success(HISTORY_COPY.removed, SALES_TOAST)
          onClose()
        } catch (error) {
          toastApiErrorAt(error, SALES_TOAST)
        } finally {
          setPending(false)
        }
      }}
    >
      {HISTORY_COPY.removeBody}
    </ConfirmDialog>
  )
}
