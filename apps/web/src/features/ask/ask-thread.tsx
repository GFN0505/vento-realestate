import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleAlertIcon, RotateCwIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { AskLinkLanding } from './ask-answer-links'
import { ASK_UI } from './ask-copy'
import { AskEmpty } from './ask-empty'
import { Question, Reply, SendFailed, Working } from './ask-turn'
import type { ThreadTurn, useAsk } from './use-ask'

type Props = {
  ask: ReturnType<typeof useAsk>
  onLink: (landing: AskLinkLanding) => void
  /** An example was picked: it's asked, and the composer takes focus for the follow-up. */
  onPick: (question: string) => void
}

/**
 * The conversation, oldest first. The newest turn's top scrolls into view when it's asked and
 * again when its answer (or failure) lands, so the question stays at the top even when the
 * answer is taller than the panel, and nothing lands under the composer.
 */
export function AskThread({ ask, onLink, onPick }: Props) {
  const { thread, queued } = ask
  const last = useRef<HTMLLIElement>(null)
  const count = thread.turns.length + (queued ? 1 : 0)
  const lastRow = thread.turns.at(-1)
  const moment = `${count}:${queued ? 'queued' : (lastRow?.status ?? '')}`
  useEffect(() => {
    if (moment.startsWith('0:')) return
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    last.current?.scrollIntoView?.({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
  }, [moment])

  if (ask.loading && !queued) return <ThreadSkeleton />
  if (ask.loadError && !queued) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border bg-background px-4 py-4 text-sm">
        <p className="flex items-center gap-2">
          <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-status-rose-fg" />
          {ASK_UI.loadFailed}
        </p>
        <Button variant="outline" size="sm" onClick={ask.reload} className="max-sm:h-11">
          <RotateCwIcon aria-hidden />
          {ASK_UI.retry}
        </Button>
      </div>
    )
  }
  if (count === 0) {
    return (
      <AskEmpty
        examples={ask.examples}
        onPick={onPick}
        disabled={ask.pending || ask.examplesStale}
      />
    )
  }
  const lastKey = thread.turns.at(-1)?.key
  return (
    <ol className="flex flex-col gap-6">
      {thread.turns.map((row) => (
        <li
          key={row.key}
          ref={!queued && row.key === lastKey ? last : undefined}
          className="flex scroll-mt-4 flex-col gap-3"
        >
          <Turn row={row} latest={row.key === lastKey} ask={ask} onLink={onLink} />
        </li>
      ))}
      {queued && (
        <li ref={last} className="flex scroll-mt-4 flex-col gap-3">
          <Question>{queued}</Question>
          <Working />
        </li>
      )}
    </ol>
  )
}

function Turn({
  row,
  latest,
  ask,
  onLink,
}: {
  row: ThreadTurn
  latest: boolean
  ask: Props['ask']
  onLink: (landing: AskLinkLanding) => void
}) {
  if (row.status === 'pending') {
    return (
      <>
        <Question>{row.question}</Question>
        <Working />
      </>
    )
  }
  if (row.status === 'error') {
    return (
      <>
        <Question>{row.question}</Question>
        <SendFailed error={row.error} onRetry={() => ask.retry(row.key, row.question)} />
      </>
    )
  }
  const { question, reply } = row.turn
  // Only the newest turn offers Try again, and only while nothing else is on its way.
  const canAct = latest && !ask.pending && question !== null
  return (
    <>
      {question === null ? (
        <p className="text-muted-foreground text-sm italic">{ASK_UI.erased}</p>
      ) : (
        <Question>{question}</Question>
      )}
      {reply ? (
        <Reply
          reply={reply}
          onRetry={canAct && question ? () => ask.retry(row.key, question) : null}
          onLink={onLink}
        />
      ) : (
        question !== null && <p className="text-muted-foreground text-sm">{ASK_UI.stillWorking}</p>
      )}
    </>
  )
}

/** The thread's shape while the latest conversation loads: a question and an answer. */
function ThreadSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3">
      <Skeleton className="ml-auto h-11 w-3/4 rounded-xl" />
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-10 w-full rounded-lg" />
    </div>
  )
}
