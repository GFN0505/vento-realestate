import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { MAP_COPY } from '../map/map-words'
import { QuietLine, RefusalLine, WarningLines } from './boundary-notices'
import { BOUNDARY_COPY, outsideAreaOfUseLine, outsideStateLine } from './boundary-words'
import type { BoundaryCheck } from './use-boundary-check'

type Props = {
  check: BoundaryCheck
  systemLabel: string | null
  stateName: string | null
  /** Swap easting and northing, offered when the server says it would put them right. */
  swap: ReactNode
  offlineLine: boolean
}

/**
 * What `boundaries.check` found, under the area check: the refusal (outside Nigeria, far too
 * large) with Swap when it helps, or the amber warnings; quiet lines while checking, paused by
 * the rate limit, or offline. The last answer stays (faded) while the next is on its way.
 */
export function CheckNotices({ check, systemLabel, stateName, swap, offlineLine }: Props) {
  if (!check.ready) return null
  if (check.offline) return offlineLine ? <QuietLine>{MAP_COPY.previewOffline}</QuietLine> : null
  if (check.refusal) {
    return (
      <RefusalLine
        message={check.refusal.message}
        action={check.refusal.swapSuggested ? swap : undefined}
      />
    )
  }
  const result = check.result
  const placement = result
    ? [
        ...(result.outsideState && stateName ? [outsideStateLine(stateName)] : []),
        ...(result.outsideAreaOfUse && systemLabel ? [outsideAreaOfUseLine(systemLabel)] : []),
      ]
    : []
  return (
    <>
      {result && (
        <div
          aria-busy={!check.current || undefined}
          className={cn('transition-opacity duration-150', !check.current && 'opacity-60')}
        >
          <WarningLines
            findings={result}
            placement={placement}
            action={result.swapSuggested ? swap : undefined}
            newTab
          />
        </div>
      )}
      {check.paused ? (
        <QuietLine>{check.paused}</QuietLine>
      ) : check.failed ? (
        <QuietLine>
          {BOUNDARY_COPY.checkFailed}{' '}
          <button
            type="button"
            onClick={check.retry}
            className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
          >
            {BOUNDARY_COPY.tryAgain}
          </button>
        </QuietLine>
      ) : check.checking && !result ? (
        <QuietLine>{BOUNDARY_COPY.checking}</QuietLine>
      ) : null}
    </>
  )
}
