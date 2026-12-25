import { AiMarker, AiStar } from '@vento/ui/components/ai-marker'
import { CommandGroup, CommandItem } from '@vento/ui/ui/command'
import { useCommandState } from 'cmdk'

export const ASK_ROW_VALUE = 'ask:question'
export const OPEN_ASK_VALUE = 'ask:open'
/** Above zero, so it always shows, and below any real match, so its group sorts last. */
const ASK_ROW_SCORE = 1e-6
/** Above any real match (scores are at most 1), so "ask…" puts Open Ask first. */
const OPEN_ASK_FIRST = 2

/**
 * The two Ask rows' scores, or null for every other row. Open Ask goes first when the search
 * starts with "ask" and otherwise ranks like any action; Ask “…” always shows, last.
 */
export function askRowScore(value: string, search: string): number | null {
  if (value === ASK_ROW_VALUE) return ASK_ROW_SCORE
  if (value === OPEN_ASK_VALUE && search.trim().toLowerCase().startsWith('ask')) {
    return OPEN_ASK_FIRST
  }
  return null
}

/** The star in ⌘K's rows, in the AI colour (rows otherwise tint every icon muted). */
const star = <AiStar className="size-4! text-ai!" />

/** ⌘K's Open Ask, a normal action in the default list (plan §6, ui-designer). */
export function OpenAskRow({ onSelect }: { onSelect: () => void }) {
  return (
    <CommandGroup value="ask-open">
      <CommandItem
        value={OPEN_ASK_VALUE}
        keywords={['Open Ask', 'ai question assistant chat about your business']}
        onSelect={onSelect}
      >
        {star}
        Open Ask
        <AiMarker />
      </CommandItem>
    </CommandGroup>
  )
}

/**
 * ⌘K's last row while someone has typed (plan §6): Ask “…” with the AI marker (the footer says
 * "Tab to ask"). In a group of its own, because cmdk sorts groups by their best match and moves
 * loose rows above them.
 */
export function AskRow({ question, onSelect }: { question: string; onSelect: () => void }) {
  return (
    <CommandGroup value="ask">
      <CommandItem value={ASK_ROW_VALUE} keywords={[question]} onSelect={onSelect}>
        {star}
        <span className="min-w-0 truncate">Ask “{question}”</span>
        <AiMarker />
      </CommandItem>
    </CommandGroup>
  )
}

/** The footer's Enter hint: "↵ to ask" while an Ask row is the selected one. */
export function EnterHint() {
  const onAsk = useCommandState(
    (state) => state.value === ASK_ROW_VALUE || state.value === OPEN_ASK_VALUE,
  )
  return <span>{onAsk ? '↵ to ask' : '↵ to open'}</span>
}
