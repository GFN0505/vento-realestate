import type { RegistrationSummary, VendorScorecard } from '@vento/shared'
import { hasHistory } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { registrationWords, scoreLine, VENDORS_COPY } from './vendor-words'

const TONE_TEXT = { amber: 'text-status-amber-fg', rose: 'text-status-rose-fg' } as const

/**
 * "COREN · Expires 31 Mar 2027"; the date amber when it expires within 30 days, rose once
 * expired (with the word, never colour alone). "No registration" when there's none.
 */
export function RegistrationCell({
  registration,
  stacked = false,
  className,
}: {
  registration: RegistrationSummary | null
  /** The table's two lines (board Contractors): the body, then the date, never cut short. */
  stacked?: boolean
  className?: string
}) {
  if (!registration) {
    return <span className={cn('text-muted-foreground', className)}>No registration</span>
  }
  const words = registrationWords(registration)
  const when = (
    <span
      className={cn(
        'whitespace-nowrap',
        words.tone ? `font-semibold ${TONE_TEXT[words.tone]}` : 'text-muted-foreground',
        stacked && 'text-xs',
      )}
    >
      {words.when}
    </span>
  )
  if (stacked) {
    return (
      <span className={cn('flex flex-col tabular-nums', className)}>
        <span className="font-medium">{words.body}</span>
        {when}
      </span>
    )
  }
  return (
    <span className={cn('block truncate tabular-nums', className)}>
      <span className="font-medium">{words.body}</span>
      <span className="text-muted-foreground"> · </span>
      {when}
    </span>
  )
}

/** The three measures in one line, or a quiet dash under 3 POs. */
export function ScoreCell({
  scorecard,
  className,
}: {
  scorecard: VendorScorecard
  className?: string
}) {
  // A quiet dash without history; the list explains it once, under the rows (ScoreNote).
  if (!hasHistory(scorecard)) {
    return (
      <span className={cn('text-muted-foreground', className)}>
        <span aria-hidden>—</span>
        <span className="sr-only">{VENDORS_COPY.notEnoughHistory}</span>
      </span>
    )
  }
  const line = scoreLine(scorecard)
  return (
    <span title={line} className={cn('tabular-nums', className)}>
      {line}
    </span>
  )
}

/** Under the rows, once, when a score on the page is a dash: why, and when it fills in. */
export function ScoreNote({ rows }: { rows: readonly { scorecard: VendorScorecard }[] }) {
  if (rows.every((r) => hasHistory(r.scorecard))) return null
  return <p className="text-muted-foreground text-xs">{VENDORS_COPY.scoreNote}</p>
}
