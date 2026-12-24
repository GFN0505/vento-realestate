import type { ReminderPreviewItem } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { InfoIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { type RefObject, useEffect, useRef } from 'react'
import { SheetFrame } from '@/features/team/sheet-frame'
import { ReminderPreviewCard } from './reminder-preview-card'
import { REMINDER_COPY, sendLabel } from './reminder-words'
import { type RemindersVia, useSendReminders } from './use-send-reminders'

export type SendReminderSheetProps = {
  open: boolean
  subscriptionIds: readonly string[]
  /** Sent (or every one skipped): the page lets the picked buyers go. */
  onSent: () => void
  onClose: () => void
  /** Whose procedures send: Sales' Overdue buyers (default) or Finance's Buyers who owe. */
  via?: RemindersVia
}

/**
 * Send reminder (plan §6, row 134): one card per buyer with the email exactly as it would go,
 * or why it's skipped; **Send 2 reminders**. On a phone with one buyer, **Share** hands the
 * message to the share sheet (WhatsApp, SMS), which isn't recorded (question 8).
 */
export function SendReminderSheet({
  open,
  subscriptionIds,
  onSent,
  onClose,
  via = 'sales',
}: SendReminderSheetProps) {
  const ready = open && subscriptionIds.length > 0
  // While a send is on its way the sheet stays: closing mid-send would hide how it ended.
  const busy = useRef(false)
  return (
    <Sheet open={ready} onOpenChange={(next) => !next && !busy.current && onClose()}>
      <SheetFrame title={REMINDER_COPY.title} description={REMINDER_COPY.intro}>
        {ready && (
          <Preview
            busy={busy}
            via={via}
            subscriptionIds={subscriptionIds}
            onSent={() => {
              onSent()
              onClose()
            }}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

/** The share sheet, where the phone has one; closing it isn't a failure. */
const canShareText = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

async function shareMessage(item: ReminderPreviewItem) {
  try {
    await navigator.share({ title: item.subject ?? undefined, text: item.lines.join('\n\n') })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    throw error
  }
}

function Preview({
  busy,
  via,
  subscriptionIds,
  onSent,
  onClose,
}: Pick<SendReminderSheetProps, 'subscriptionIds' | 'onSent' | 'onClose'> & {
  busy: RefObject<boolean>
  via: RemindersVia
}) {
  const online = useOnline()
  const phone = useMediaQuery(PHONE_QUERY)
  const r = useSendReminders(subscriptionIds, onSent, via)
  useEffect(() => {
    busy.current = r.pending
  }, [busy, r.pending])
  const only = r.items.length === 1 ? r.sendable[0] : undefined
  const share = phone && only && canShareText() ? only : null
  return (
    <div className="flex min-h-full flex-col gap-3">
      {r.preview.isError && !r.preview.data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {REMINDER_COPY.loadError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void r.preview.refetch()}
            disabled={r.preview.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !r.preview.data ? (
        <div aria-busy className="flex flex-col gap-3">
          {subscriptionIds.slice(0, 3).map((id) => (
            <div key={id} className="flex flex-col gap-3 rounded-[10px] border bg-card p-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-24 w-full" />
            </div>
          ))}
        </div>
      ) : (
        <ul aria-label="Reminders" className="flex flex-col gap-3">
          {r.items.map((item) => (
            <li key={item.subscriptionId}>
              <ReminderPreviewCard item={item} />
            </li>
          ))}
        </ul>
      )}
      <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto flex flex-col gap-3 border-t bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
        {r.quiet && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-status-amber-border bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg"
          >
            <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            {REMINDER_COPY.quietHours}
          </p>
        )}
        {r.refusal && (
          <p role="alert" className="text-[13px] text-destructive">
            {r.refusal}
          </p>
        )}
        {r.preview.data && r.sendable.length === 0 && (
          <p className="text-[13px] text-muted-foreground">{REMINDER_COPY.nothingToSend}</p>
        )}
        {share && <p className="text-muted-foreground text-xs">{REMINDER_COPY.shareNote}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {share && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void shareMessage(share).catch(() => {})}
              className="max-md:h-11 max-md:flex-1"
            >
              <Share2Icon aria-hidden />
              Share
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={r.pending}
            className="max-md:h-11"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void r.send()}
            disabled={r.pending || r.quiet || !online || r.sendable.length === 0}
            aria-busy={r.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {r.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {sendLabel(r.preview.data ? r.sendable.length : subscriptionIds.length, r.quiet)}
          </Button>
        </div>
      </div>
    </div>
  )
}
