import { ASK_COPY, ASK_QUESTION_MAX } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ArrowUpIcon, WifiOffIcon } from 'lucide-react'
import type { Ref } from 'react'
import { ASK_UI } from './ask-copy'

/** The counter appears from here (plan §6), so it's there before the limit, not all the time. */
const COUNT_FROM = 400

type Props = {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  /** An answer is coming: typing goes on, sending waits. */
  pending: boolean
  offline: boolean
  /** No room for another question: the composer rests and New conversation is offered. */
  full: boolean
  onNewConversation: () => void
  ref: Ref<HTMLTextAreaElement>
}

/** "Ask about your business": Enter sends, Shift+Enter a new line, 500 characters at most. */
export function AskComposer({
  value,
  onChange,
  onSend,
  pending,
  offline,
  full,
  onNewConversation,
  ref,
}: Props) {
  const blocked = pending || offline || full || value.trim() === ''
  const counting = value.length >= COUNT_FROM
  return (
    <div className="relative flex flex-col gap-2 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
      {/* Over the thread's foot, not above the box: the composer never moves when it shows. */}
      {offline && (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-4 bottom-full mb-2 flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-muted-foreground text-xs shadow-sm sm:inset-x-5"
        >
          <WifiOffIcon aria-hidden className="size-3.5 shrink-0" />
          {ASK_COPY.offline}
        </p>
      )}
      {full ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3.5 py-2.5 text-sm">
          <span>{ASK_COPY.conversationFull}</span>
          <Button size="sm" onClick={onNewConversation} className="max-sm:h-11">
            {ASK_UI.newConversation}
          </Button>
        </div>
      ) : (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!blocked) onSend()
          }}
        >
          <label htmlFor="ask-question" className="sr-only">
            {ASK_COPY.placeholder}
          </label>
          <textarea
            ref={ref}
            id="ask-question"
            name="question"
            rows={1}
            value={value}
            maxLength={ASK_QUESTION_MAX}
            placeholder={ASK_COPY.placeholder}
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby={counting ? 'ask-counter' : undefined}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              // Enter sends; Shift+Enter is a new line; a word still being composed isn't sent.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!blocked) onSend()
            }}
            className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none rounded-[10px] border border-input bg-background px-3.5 py-2.5 text-base text-foreground leading-snug outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:text-sm"
          />
          <Button
            type="submit"
            size="icon"
            aria-label={ASK_UI.send}
            aria-disabled={blocked}
            className={cn('size-11 shrink-0 rounded-[10px]', blocked && 'opacity-50')}
          >
            <ArrowUpIcon aria-hidden className="size-5" />
          </Button>
        </form>
      )}
      <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
        <span>{ASK_COPY.footer}</span>
        {counting && !full && (
          <span id="ask-counter" className="shrink-0 tabular-nums">
            <span aria-hidden>
              {value.length} / {ASK_QUESTION_MAX}
            </span>
            <span className="sr-only">{ASK_UI.counter(value.length, ASK_QUESTION_MAX)}</span>
          </span>
        )}
      </div>
    </div>
  )
}
