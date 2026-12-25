import type { AskReply } from '@vento/shared'
import { ASK_COPY } from '@vento/shared'
import { AiMarker, AiStar } from '@vento/ui/components/ai-marker'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, InfoIcon, RotateCwIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { type AskLinkLanding, AskLinks } from './ask-answer-links'
import { ASK_UI } from './ask-copy'

/** Replies the server gives without the model: not AI-produced, so no AI marker (decision 0022). */
const FIXED = new Set<AskReply['kind']>(['limit_reached', 'conversation_full', 'unavailable'])

export function Question({ children }: { children: ReactNode }) {
  return (
    <p className="self-end rounded-xl bg-muted px-3.5 py-3 text-[15px] leading-snug max-w-[88%] [overflow-wrap:anywhere]">
      {children}
    </p>
  )
}

/** "Working it out…" while the answer comes (the panel's live region says it too). */
export function Working() {
  return (
    <p className="flex items-center gap-2 text-muted-foreground text-sm">
      <AiStar className="size-3.5 text-ai motion-safe:animate-pulse" />
      {ASK_COPY.working}
    </p>
  )
}

/** Nothing owed isn't news: ₦0 and ₦0.00 stay plain. */
const ZERO = /^[₦$£€]0(?:\.0+)?$/

/** Money in an answer stands out, as on the boards ("₦186,400,000"). */
function Emphasised({ text }: { text: string }) {
  const parts = text.split(/([₦$£€][\d,]+(?:\.\d+)?(?:\s?(?:bn|m|k)\b)?)/)
  return parts.map((part, i) =>
    i % 2 === 1 && !ZERO.test(part) ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the split's positions are the identity
      <strong key={i} className="font-semibold">
        {part}
      </strong>
    ) : (
      part
    ),
  )
}

type ReplyProps = {
  reply: AskReply
  /** Try again (unavailable); null on older turns. A full conversation's one New conversation
   * is the composer's. */
  onRetry: (() => void) | null
  onLink: (landing: AskLinkLanding) => void
}

/** One answer: marker and basis, the answer, any suggestions, then up to 3 page links. */
export function Reply({ reply, onRetry, onLink }: ReplyProps) {
  if (FIXED.has(reply.kind)) {
    return (
      <Notice tone={reply.kind === 'unavailable' ? 'problem' : 'info'}>
        <p>{reply.answer}</p>
        {reply.kind === 'unavailable' && onRetry && (
          <RetryButton onClick={onRetry}>{ASK_UI.tryAgain}</RetryButton>
        )}
      </Notice>
    )
  }
  return (
    <div className="flex flex-col gap-2.5">
      {/* The basis wraps beside the chip, never below it, on phones too. */}
      <div className="flex items-start gap-2">
        <AiMarker />
        {reply.basis?.trim() && (
          <span className="min-w-0 flex-1 pt-px text-muted-foreground text-xs [overflow-wrap:anywhere]">
            {reply.basis}
          </span>
        )}
      </div>
      <p className="whitespace-pre-line text-[15px] tabular-nums leading-relaxed [overflow-wrap:anywhere]">
        <Emphasised text={reply.answer} />
      </p>
      {reply.suggestions.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-ai-border bg-ai-bg px-3.5 py-3">
          <span className="font-semibold text-[11px] text-ai uppercase tracking-[0.04em]">
            {ASK_UI.suggestions}
          </span>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-sm leading-snug">
            {reply.suggestions.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      <AskLinks links={reply.links} onLink={onLink} />
    </div>
  )
}

/** A send that failed before an answer: the question stays, with the reason and Try again. */
export function SendFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <Notice tone="problem">
      <p>{error}</p>
      <RetryButton onClick={onRetry}>{ASK_UI.tryAgain}</RetryButton>
    </Notice>
  )
}

function Notice({ tone, children }: { tone: 'info' | 'problem'; children: ReactNode }) {
  const Icon = tone === 'problem' ? CircleAlertIcon : InfoIcon
  return (
    <div className="flex gap-2.5 rounded-lg border bg-background px-3.5 py-3 text-sm leading-snug">
      <Icon
        aria-hidden
        className={
          tone === 'problem'
            ? 'mt-px size-4 shrink-0 text-status-rose-fg'
            : 'mt-px size-4 shrink-0 text-muted-foreground'
        }
      />
      <div className="flex min-w-0 flex-col items-start gap-2.5">{children}</div>
    </div>
  )
}

function RetryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} className="max-sm:h-11">
      <RotateCwIcon aria-hidden />
      {children}
    </Button>
  )
}
