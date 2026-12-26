import { Link } from '@tanstack/react-router'
import type { OpeningRound } from '@vento/shared'
import { postedLine } from './opening-words'

/**
 * "Posted as JE-0001 on 24 Dec 2026, approved by Tunde Bakare · View entry" (Finance slice 4 plan §7):
 * the opening balances' entry, one click from Books settings and the opening balances.
 */
export function PostedEntry({ posted }: { posted: NonNullable<OpeningRound['posted']> }) {
  return (
    <>
      <span>{postedLine(posted)}</span>
      {' · '}
      <Link
        to="/finance/accounting/journals/{-$entryId}"
        params={{ entryId: posted.entryId }}
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        preload="intent"
        aria-label={`View entry ${posted.number}`}
        // The phone's 44 px target comes from a pseudo-element, so the line keeps its height.
        className="relative rounded-sm font-semibold text-link underline-offset-4 outline-hidden after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:after:hidden"
      >
        View entry
      </Link>
    </>
  )
}
