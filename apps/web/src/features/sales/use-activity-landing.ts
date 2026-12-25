import { useNavigate, useRouterState, useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'

/*
 * An Ask answer links to a sale or a unit with `?activity=1` (Ask brick 2 plan §7). Those pages
 * show Activity as a section, not a tab, so the page scrolls it into view once it has loaded,
 * moves focus to its heading, then drops the parameter so a refresh or Back doesn't jump again.
 */

/** Whether the address asks to land on Activity (`?activity=1`, as parsed or as typed). */
export const wantsActivity = (search: Record<string, unknown>): boolean =>
  search.activity === 1 || search.activity === '1'

/** Scrolls the section holding `heading` to the top of the view and focuses the heading. */
export function landOn(heading: HTMLElement): void {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const section = heading.closest('section') ?? heading
  section.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  heading.focus({ preventScroll: true })
}

/**
 * Lands on the Activity section whose heading has `headingId`, once `ready` (its events or its
 * error are on screen). Waits for the router to settle and two frames, so the new page's scroll
 * to the top and its title focus (`useRouteFocus`) run first and don't undo the landing.
 */
export function useActivityLanding(headingId: string, ready: boolean): void {
  const wanted = useSearch({ strict: false, select: wantsActivity })
  const settled = useRouterState({ select: (s) => s.status === 'idle' })
  const navigate = useNavigate()

  useEffect(() => {
    if (!wanted || !ready || !settled) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const heading = document.getElementById(headingId)
        if (heading) landOn(heading)
        void navigate({
          to: '.',
          search: (prev) => ({ ...prev, activity: undefined }),
          replace: true,
          // A search-only change: keep the position just scrolled to.
          resetScroll: false,
        })
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [wanted, ready, settled, headingId, navigate])
}
