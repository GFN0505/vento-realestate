import { cn } from '@vento/ui/lib/utils'
import { useEffect, useRef } from 'react'

// Where the match panel puts its actions and focus (Finance slice 13 plan §7).

export type MatchLayout = 'panel' | 'sheet'

/** Moving on: focus goes to the next payment's title, so keyboards and screen readers follow. */
export function focusTitle(layout: MatchLayout) {
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(
        layout === 'sheet' ? '[data-slot="sheet-title"]' : '#unmatched-item',
      )
      ?.focus(),
  )
}

export const bar = (layout: MatchLayout) =>
  cn(
    'flex flex-col gap-2',
    // Phones and tablets: the board's bottom bar, above the keyboard and the home indicator. The
    // sheet's body is padded, and sticky stops at its padding: -bottom-5 takes the bar to the edge.
    layout === 'sheet' &&
      'sticky -bottom-5 z-10 -mx-5 -mb-5 mt-auto border-t bg-card px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6',
  )

/** Focus after a move inside the panel: on the picked sale, or back on the search box. */
export function useFocusAfter() {
  const picked = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLElement>(null)
  const want = useRef<'picked' | 'search' | null>(null)
  useEffect(() => {
    const target = want.current
    if (!target) return
    // The address moves after the click: wait for the render that shows the target.
    const el =
      target === 'picked'
        ? picked.current
        : area.current?.querySelector<HTMLInputElement>('input[type="search"]')
    if (!el) return
    want.current = null
    el.focus()
  })
  const next = (t: 'picked' | 'search') => {
    want.current = t
  }
  return { picked, area, next }
}
