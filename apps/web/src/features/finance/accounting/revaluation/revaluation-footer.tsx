import { Link } from '@tanstack/react-router'
import type { RevaluationPreview } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ScaleIcon } from 'lucide-react'
import { currencyTotalText, lockedDoneText, REVALUATION_COPY, totalText } from './revaluation-words'

export const POST_ID = 'reval-post'
/** **Open Month locking**, focused once a run leaves nothing to move. */
export const LOCKING_LINK_ID = 'reval-locking'
const WHY_ID = 'reval-post-why'
const LINK =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  preview: Pick<
    RevaluationPreview,
    'totals' | 'net' | 'offsetAccount' | 'blocked' | 'entityId' | 'on' | 'units'
  >
  /** Why it can't post (the server's words), or null. */
  reason: string | null
  /** Accounting create in this company: the button and its prompts show. */
  canPost: boolean
  /** The figures on screen are for another rate, still reading. */
  reading: boolean
  onPost: () => void
}

/** Something would move: a total is worth showing, locked or not. */
const moves = (units: Props['preview']['units']) =>
  units.some((u) => u.difference !== null && !/^-?0(\.0+)?$/.test(u.difference))

/** The total and the reason (or what's next), as the footer shows them. */
function wordsOf({ preview, reason, canPost }: Props) {
  const locked = preview.blocked === 'locked'
  const moving = moves(preview.units)
  // A total only for a run that would post: not a date to come, a missing rate or nothing.
  const total =
    preview.blocked === null ||
    preview.blocked === 'posting' ||
    preview.blocked === 'stopped' ||
    preview.blocked === 'too_large' ||
    preview.blocked === 'account_unusable' ||
    (locked && moving)
  return {
    total,
    reason: locked && !moving ? lockedDoneText(preview.on) : canPost ? reason : null,
    books: canPost && (preview.blocked === 'posting' || preview.blocked === 'stopped'),
    // Locked with something to move, or nothing left after a run: Month locking is where to go.
    locking: canPost && ((locked && moving) || preview.blocked === 'nothing'),
  }
}

/**
 * What the run posts and **Post revaluation** (sticky on phones, the total on one line there).
 * The total goes to FX gains and losses: unrealised (or Opening balance equity for the start),
 * per currency when more than one moves. When it can't post, the button stays (focusable) and
 * the reason is linked to it. Someone who can't post sees the figures without the prompts.
 */
export function RevaluationFooter(props: Props) {
  const { preview, canPost, reading, onPost } = props
  const w = wordsOf(props)
  const off = props.reason !== null || reading
  if (!w.total && !w.reason && !canPost) return null
  return (
    <section
      aria-label="Post"
      className="flex flex-col gap-3 rounded-[12px] border bg-card p-4 max-md:sticky max-md:bottom-[calc(var(--tabbar-height)+0.5rem)] max-md:z-10 max-md:shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {w.total && (
          // Phones: one line, cut short at the end (the account is in the table and the sheet).
          <p className="font-semibold text-sm tabular-nums max-md:truncate md:[overflow-wrap:anywhere]">
            {totalText(preview.net, preview.offsetAccount)}
          </p>
        )}
        {w.total && preview.totals.length > 1 && (
          <p className="text-[13px] text-muted-foreground tabular-nums max-md:hidden">
            {preview.totals.map((t) => currencyTotalText(t.currency, t.net)).join(' · ')}
          </p>
        )}
        {w.reason && (
          <p
            id={WHY_ID}
            aria-live="polite"
            className={cn(
              'text-[13px] [overflow-wrap:anywhere]',
              preview.blocked === 'nothing' ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {w.reason}
          </p>
        )}
        {(w.books || w.locking) && (
          // Beside the reason, not in it: the button's description stays the reason alone.
          <div className="flex flex-wrap gap-x-4">
            {w.books && (
              <Link
                to="/finance/accounting/books"
                search={{ entity: preview.entityId }}
                preload="intent"
                className={cn(LINK, 'text-[13px]')}
              >
                Open Books settings
              </Link>
            )}
            {w.locking && (
              <Link
                id={LOCKING_LINK_ID}
                to="/finance/accounting/month-locking"
                search={{ entity: preview.entityId, through: preview.on }}
                preload="intent"
                className={cn(LINK, 'text-[13px]')}
              >
                {REVALUATION_COPY.openLocking}
              </Link>
            )}
          </div>
        )}
      </div>
      {canPost && (
        <Button
          id={POST_ID}
          onClick={() => !off && onPost()}
          aria-disabled={off || undefined}
          aria-describedby={w.reason ? WHY_ID : undefined}
          className="shrink-0 max-sm:h-11 max-sm:w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          <ScaleIcon aria-hidden />
          {REVALUATION_COPY.post}
        </Button>
      )}
    </section>
  )
}
