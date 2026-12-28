import { Link } from '@tanstack/react-router'
import { LOCK_MANY_HIDDEN_NAME, type LockManyResult } from '@vento/shared'
import { CircleAlertIcon, CircleCheckIcon, LockIcon } from 'lucide-react'
import type { RefObject } from 'react'
import { OVERVIEW_COPY } from './overview-words'
import type { NotSent } from './use-lock-many'

/** What the server answered, plus `unsent`: a company the sheet didn't send. */
type Outcome = LockManyResult['results'][number]['outcome'] | 'unsent'

const WORD: Record<Exclude<Outcome, 'unsent'>, string> = {
  locked: OVERVIEW_COPY.lockedRow,
  already: OVERVIEW_COPY.alreadyRow,
  skipped: OVERVIEW_COPY.skippedRow,
}

/**
 * Its 44 px phone target is an overlay (`after:`), so the row keeps the text's own height and
 * the name lines up with its icon.
 */
const LINK =
  'relative rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere] after:absolute after:inset-x-0 after:-inset-y-3 md:after:hidden'

type Props = {
  result: LockManyResult
  /** The month-end locked: a skipped company opens on it. */
  through: string
  /** The companies the sheet didn't send, listed after the answer's with their own words. */
  notSent: readonly NotSent[]
  headingRef: RefObject<HTMLHeadingElement | null>
}

/**
 * After **Lock November for 2 companies** (plan §7): the notice, then each company with what
 * happened (locked ticked; already; skipped with the server's words), then those the sheet
 * didn't send: Already locked when its lock covers the month, else Won't be locked, so the
 * notice's skipped count is the list's Skipped rows. A company not locked opens on its own page
 * at this month, where it can be looked at and locked alone.
 */
export function LockManyResultList({ result, through, notSent, headingRef }: Props) {
  const rows = [
    ...result.results,
    ...notSent.map((n) => ({
      entityId: n.row.entityId,
      companyName: n.row.companyName,
      outcome: n.covered ? ('already' as const) : ('unsent' as const),
      // Its word says it; the why would only repeat it.
      message: n.covered ? null : n.why,
    })),
  ]
  return (
    <section aria-labelledby="lock-many-result" className="flex flex-col gap-3 text-[13px]">
      <h3
        id="lock-many-result"
        ref={headingRef}
        tabIndex={-1}
        aria-live="polite"
        className="font-semibold text-sm outline-hidden"
      >
        {result.notice}
      </h3>
      <ul aria-label={OVERVIEW_COPY.results} className="flex flex-col divide-y">
        {rows.map((r) => (
          <li key={r.entityId} className="flex gap-3 py-2.5">
            <OutcomeIcon outcome={r.outcome} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                {(r.outcome === 'skipped' || r.outcome === 'unsent') &&
                r.companyName !== LOCK_MANY_HIDDEN_NAME ? (
                  <Link
                    to="."
                    search={{ entity: r.entityId, through }}
                    preload="intent"
                    className={LINK}
                  >
                    {r.companyName}
                  </Link>
                ) : (
                  <span className="font-medium [overflow-wrap:anywhere]">{r.companyName}</span>
                )}
                <span className="text-muted-foreground">
                  {r.outcome === 'unsent' ? OVERVIEW_COPY.skipped : WORD[r.outcome]}
                </span>
              </span>
              {r.message && r.outcome !== 'locked' && (
                <span className="text-muted-foreground">{r.message}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function OutcomeIcon({ outcome }: { outcome: Outcome }) {
  const cls = 'mt-0.5 size-[18px] shrink-0'
  if (outcome === 'locked')
    return <CircleCheckIcon aria-hidden className={`${cls} text-status-emerald-fg`} />
  if (outcome === 'already')
    return <LockIcon aria-hidden className={`${cls} text-muted-foreground`} />
  return <CircleAlertIcon aria-hidden className={`${cls} text-status-amber-fg`} />
}
