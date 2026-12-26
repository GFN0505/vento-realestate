import { useCommandState } from 'cmdk'
import { type RefObject, useEffect, useRef } from 'react'

/** Keys that move ⌘K's highlight by hand (cmdk's arrows and its vim and Emacs pairs). */
const MOVES = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'])

/*
 * cmdk highlights the first row in the list when the search changes, but it never reorders its
 * groups (1.1.1 looks groups up by the wrong attribute), so the first row is the first group's
 * best, not the best of all: "ledger" landed on Go to Finance above Finance's Go to Account
 * ledger. Rows that arrive after the search (the results chunk on first open, a JE number's
 * entry) kept whatever came first, often Ask. Until someone moves the highlight themselves, each
 * change in what matches puts it on the best-scoring row, through cmdk's own pointer selection
 * so the input's active option stays true.
 */

/** Tracks whether the highlight was moved by hand since the search last changed. */
export function useBestFirst(search: string) {
  const moved = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on every new search
  useEffect(() => {
    moved.current = false
  }, [search])
  return {
    onKeyDown: (event: { key: string; ctrlKey: boolean }) => {
      if (MOVES.has(event.key) || (event.ctrlKey && /^[jknp]$/.test(event.key))) {
        moved.current = true
      }
    },
    // Only a real pointer counts: the selection below is a pointer move of its own.
    onPointerMove: (event: { nativeEvent: Event }) => {
      if (event.nativeEvent.isTrusted) moved.current = true
    },
    moved,
  }
}

/** Inside `<Command>`: on each change in the matching rows, the best row takes the highlight. */
export function BestFirst({ search, moved }: { search: string; moved: RefObject<boolean> }) {
  // The best row's id; on a tie the first in the list.
  const best = useCommandState((s) => {
    let top: string | null = null
    let score = 0
    for (const el of document.querySelectorAll('[cmdk-item]')) {
      const v = s.filtered.items.get(el.id) ?? 0
      if (v > score && el.getAttribute('aria-disabled') !== 'true') {
        top = el.id
        score = v
      }
    }
    return top
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the best row changes
  useEffect(() => {
    if (!search.trim() || moved.current || !best) return
    const row = document.getElementById(best)
    if (!row || row.getAttribute('aria-selected') === 'true') return
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    row.scrollIntoView({ block: 'nearest' })
  }, [best])
  return null
}
