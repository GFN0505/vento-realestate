import { ASK_COPY } from '@vento/shared'
import { AiStar } from '@vento/ui/components/ai-marker'
import { ASK_UI } from './ask-copy'

/** The empty panel (spec "User flow" 4): what Ask does, then examples that fit; a tap sends. */
export function AskEmpty({
  examples,
  onPick,
  disabled,
}: {
  examples: readonly string[]
  onPick: (question: string) => void
  disabled: boolean
}) {
  return (
    <div className="flex flex-col gap-5 py-2">
      <div className="flex flex-col items-start gap-3">
        <span className="flex size-11 items-center justify-center rounded-xl border border-ai-border bg-ai-bg">
          <AiStar className="size-5 text-ai" />
        </span>
        <p className="text-[15px] text-muted-foreground leading-relaxed">{ASK_COPY.empty}</p>
      </div>
      {examples.length > 0 && (
        <section aria-labelledby="ask-examples" className="flex flex-col gap-2">
          <h3
            id="ask-examples"
            className="font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]"
          >
            {ASK_UI.examples}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {examples.map((example) => (
              <li key={example}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(example)}
                  className="flex min-h-11 w-full items-center rounded-lg bg-muted px-3.5 py-2.5 text-left text-sm outline-hidden transition-colors hover:bg-highlight active:bg-border focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 sm:min-h-10"
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
