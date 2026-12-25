import { ASK_COPY } from '@vento/shared'
import { useRef } from 'react'
import type { ThreadTurn } from './use-ask'

/**
 * What the panel's live region says: "Working it out…" while an answer comes, then the answer
 * (or why it didn't come). Only for questions asked since the panel last opened: reopening it on
 * an old conversation, or on one answered while it was closed, reads nothing out.
 */
export function useAskAnnouncement(
  open: boolean,
  turns: readonly ThreadTurn[],
  queued: string | null,
): string {
  const asked = useRef(new Set<string>())
  // Each open starts afresh: what was asked before a close isn't read out again on reopening.
  const wasOpen = useRef(open)
  if (open && !wasOpen.current) asked.current.clear()
  wasOpen.current = open
  const last = turns.at(-1)
  if (queued) return ASK_COPY.working
  if (!last) return ''
  if (last.status === 'pending') {
    asked.current.add(last.key)
    return ASK_COPY.working
  }
  if (!asked.current.has(last.key)) return ''
  if (last.status === 'error') return last.error
  return last.turn.reply?.answer ?? ''
}
