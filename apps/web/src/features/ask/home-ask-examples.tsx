import { useQuery } from '@tanstack/react-query'
import { ASK_UI } from './ask-copy'
import { preloadAskPanel } from './ask-entry'
import { ExamplesLoading } from './home-ask'
import { conversationQuery } from './use-ask'

/** Home's examples are the panel's own for Home: one fetch serves both. */
const HOME = { key: 'home' } as const
const SHOWN = 3

/** Ask on Home's examples (its lazy part): the first three; a tap asks it in the panel. */
export function HomeAskExamples({ onPick }: { onPick: (question: string) => void }) {
  const examples = useQuery({ ...conversationQuery(HOME), select: (d) => d.examples })
  if (examples.isPending) return <ExamplesLoading />
  const shown = (examples.data ?? []).slice(0, SHOWN)
  if (shown.length === 0) return null
  return (
    <ul aria-label={ASK_UI.examples} className="flex flex-wrap gap-2">
      {shown.map((example) => (
        // Two on phones, so the numbers stay near the fold.
        <li key={example} className="max-w-full max-sm:[&:nth-child(3)]:hidden">
          <button
            type="button"
            onClick={() => onPick(example)}
            onPointerEnter={preloadAskPanel}
            className="min-h-11 max-w-full rounded-full border bg-card px-4 py-2 text-left text-foreground text-sm outline-hidden transition-colors hover:bg-muted active:bg-border focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:min-h-10"
          >
            {example}
          </button>
        </li>
      ))}
    </ul>
  )
}
