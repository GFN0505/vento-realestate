import { AiMarker } from '@vento/ui/components/ai-marker'
import { openAsk, preloadAskPanel, useCanAsk } from './ask-entry'

/**
 * The top bar's Ask (tablets and desktops; phones have it in More). "Ask" and the marker, no
 * icon, so the search bar keeps its room at 1280 px. In Home's first load.
 */
export function AskButton() {
  if (!useCanAsk()) return null
  return (
    <button
      type="button"
      onClick={() => openAsk()}
      onPointerEnter={preloadAskPanel}
      onFocus={preloadAskPanel}
      aria-haspopup="dialog"
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-3 font-semibold text-[13px] text-foreground outline-hidden transition-colors hover:bg-muted active:bg-border focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      Ask
      <AiMarker />
    </button>
  )
}
