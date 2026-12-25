import { ASK_COPY, ASK_QUESTION_MAX } from '@vento/shared'
import { AiMarker, AiStar } from '@vento/ui/components/ai-marker'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowUpIcon } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { openAsk, preloadAskPanel, useCanAsk } from './ask-entry'

// The examples read the server, so they arrive in their own chunk (bundle check: only Ask's
// doors are in Home's first load). A failed download leaves the box on its own.
const HomeAskExamples = lazy(() =>
  import('./home-ask-examples').then(
    (m) => ({ default: m.HomeAskExamples }),
    () => ({ default: () => null }),
  ),
)

export const HOME_ASK_COPY = {
  title: 'Ask',
  subtitle: 'A short answer from your own figures, with the page that shows them.',
  placeholder: `${ASK_COPY.placeholder}…`,
  send: 'Send',
} as const

/**
 * Ask on Home, under the greeting: type a question or tap an example and the Ask panel opens
 * with it asked, so the answer, its basis and its links are the panel's as from any other door.
 * Only with `ai.ask` and AI → Ask, like the other doors.
 */
export function HomeAsk() {
  if (!useCanAsk()) return null
  return <HomeAskCard />
}

function HomeAskCard() {
  const [question, setQuestion] = useState('')
  const ask = (text: string) => {
    if (!text.trim()) return
    openAsk(text)
    setQuestion('')
  }
  return (
    <section
      aria-labelledby="home-ask-title"
      className="flex flex-col gap-4 rounded-2xl border border-ai-border bg-gradient-to-br from-card to-ai-bg p-4 sm:gap-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-ai-border bg-ai-bg text-ai sm:size-11">
          <AiStar className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            id="home-ask-title"
            className="flex items-center gap-2 font-heading font-semibold text-base"
          >
            {/* The space makes its name "Ask AI", as the top bar's, not "AskAI". */}
            {HOME_ASK_COPY.title} <AiMarker />
          </h2>
          <p className="text-muted-foreground text-sm">{HOME_ASK_COPY.subtitle}</p>
        </div>
      </div>
      <form
        className="relative"
        onSubmit={(event) => {
          event.preventDefault()
          ask(question)
        }}
      >
        <input
          type="text"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onFocus={preloadAskPanel}
          maxLength={ASK_QUESTION_MAX}
          placeholder={HOME_ASK_COPY.placeholder}
          aria-label={ASK_COPY.placeholder}
          autoComplete="off"
          enterKeyHint="send"
          className="h-13 w-full rounded-full border border-input bg-card pr-14 pl-5 text-base text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:h-14 sm:text-[15px]"
        />
        <button
          type="submit"
          aria-label={HOME_ASK_COPY.send}
          // Not `disabled`: it stays focusable, so Ask's panel can give focus back to it on close.
          aria-disabled={question.trim() === ''}
          onPointerEnter={preloadAskPanel}
          className="-translate-y-1/2 absolute top-1/2 right-1 flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground outline-hidden transition-[opacity,background-color] hover:bg-primary/90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 aria-disabled:opacity-50 aria-disabled:hover:bg-primary sm:right-2 sm:size-10"
        >
          <ArrowUpIcon aria-hidden className="size-4.5" />
        </button>
      </form>
      <Suspense fallback={<ExamplesLoading />}>
        <HomeAskExamples onPick={ask} />
      </Suspense>
    </section>
  )
}

/** Where the examples will be, so nothing moves when they come. */
export function ExamplesLoading() {
  return (
    <div aria-hidden className="flex flex-wrap gap-2">
      <Skeleton className="h-11 w-60 rounded-full sm:h-10 sm:w-44" />
      <Skeleton className="h-11 w-64 rounded-full sm:h-10 sm:w-52" />
      <Skeleton className="h-10 w-40 rounded-full max-sm:hidden" />
    </div>
  )
}
