import { MANUAL_REMINDERS_MAX } from '@vento/shared'
import { SendIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { OVERDUE_COPY } from './overdue-words'
import { preloadSendReminder } from './send-reminder-lazy'
import type { OverdueSelection } from './use-overdue-selection'

/**
 * The picked buyers' bar (plan §6), sticky at the foot of the page (above the tabs on phones):
 * "2 selected · No email for 1", **Clear** and **Send reminder**. Says so at the 50 limit.
 */
export function SelectionBar({
  selection,
  online,
  onSend,
}: {
  selection: OverdueSelection
  online: boolean
  onSend: () => void
}) {
  if (selection.size === 0) return null
  return (
    <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 backdrop-blur md:sticky md:bottom-4 md:mx-0 md:rounded-xl md:border md:bg-card md:px-4 md:py-3 md:shadow-lift">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p aria-live="polite" className="min-w-0 flex-1 text-[13px]">
          <span className="font-semibold tabular-nums">
            {OVERDUE_COPY.selected(selection.size)}
          </span>
          {selection.noEmail > 0 && (
            <span className="text-muted-foreground">
              {' '}
              · {OVERDUE_COPY.noEmailFor(selection.noEmail)}
            </span>
          )}
          {selection.full && (
            <span className="block text-muted-foreground text-xs">
              {OVERDUE_COPY.tooMany(MANUAL_REMINDERS_MAX)}
            </span>
          )}
        </p>
        <Button variant="ghost" onClick={selection.clear} className="max-md:h-11">
          <XIcon aria-hidden />
          Clear
        </Button>
        <Button
          onClick={onSend}
          disabled={!online}
          onPointerEnter={preloadSendReminder}
          onFocus={preloadSendReminder}
          className="max-md:h-11"
        >
          <SendIcon aria-hidden />
          {OVERDUE_COPY.sendReminder}
        </Button>
      </div>
    </div>
  )
}
