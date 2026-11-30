import { Link } from '@tanstack/react-router'
import type { BoundaryOverlap } from '@vento/shared'
import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  BOUNDARY_COPY,
  HIDDEN_OVERLAP_LINE,
  MORE_OVERLAPS_LINE,
  overlapLine,
  type ResultLine,
} from './boundary-words'

export type Findings = {
  overlaps: readonly BoundaryOverlap[]
  hiddenOverlap: boolean
  moreOverlaps: boolean
}

/** The area check: a quiet line with a tick when it matches, amber when it's more than 1% out. */
export function ResultLineView({ line }: { line: ResultLine }) {
  if (line.tone === 'warning') {
    return (
      <Alert variant="warning">
        <TriangleAlertIcon aria-hidden />
        <AlertDescription>{line.text}</AlertDescription>
      </Alert>
    )
  }
  return (
    <p className="flex items-start gap-2 text-[13px] tabular-nums">
      {line.tone === 'match' && (
        <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-emerald-fg" />
      )}
      <span className="text-pretty">{line.text}</span>
    </p>
  )
}

/**
 * Amber warnings, one line each, in one box (never a block): overlaps with parcels the viewer can
 * see (each with **Open it**), one that may exist in a company they can't, and where the
 * beacons land. Empty: nothing shows.
 */
export function WarningLines({
  findings,
  placement = [],
  action,
  newTab = false,
}: {
  findings: Findings | null
  /** While editing, Open it leaves the sheet (and what's typed) where it is. */
  newTab?: boolean
  /** Outside the state, outside the system's area of use. */
  placement?: readonly string[]
  /** Swap easting and northing, when it would put them right. */
  action?: ReactNode
}) {
  const overlaps = findings?.overlaps ?? []
  const lines = [
    ...placement.map((text) => ({ key: text, text, overlap: null })),
    ...overlaps.map((o) => ({ key: o.parcelId, text: overlapLine(o), overlap: o })),
    ...(findings?.hiddenOverlap
      ? [{ key: 'hidden', text: HIDDEN_OVERLAP_LINE, overlap: null }]
      : []),
    ...(findings?.moreOverlaps ? [{ key: 'more', text: MORE_OVERLAPS_LINE, overlap: null }] : []),
  ]
  if (lines.length === 0 && !action) return null
  return (
    <Alert variant="warning" aria-live="polite">
      <TriangleAlertIcon aria-hidden />
      <AlertDescription className="gap-2">
        <ul className="flex flex-col gap-1.5">
          {lines.map((line) => (
            <li key={line.key} className="text-pretty">
              {line.text}{' '}
              {line.overlap && (
                <Link
                  to="/land/$parcelId"
                  params={{ parcelId: line.overlap.parcelId }}
                  search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
                  target={newTab ? '_blank' : undefined}
                  // Its visible words first (label in name), then which parcel.
                  aria-label={`${BOUNDARY_COPY.openIt}: ${line.overlap.name}`}
                  className="vento-hit rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {BOUNDARY_COPY.openIt}
                </Link>
              )}
            </li>
          ))}
        </ul>
        {action}
      </AlertDescription>
    </Alert>
  )
}

/** A refusal about the beacons (outside Nigeria, far too large): the server's words, in rose. */
export function RefusalLine({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <Alert variant="destructive" aria-live="polite">
      <CircleAlertIcon aria-hidden />
      <AlertDescription className="gap-2">
        <p>{message}</p>
        {action}
      </AlertDescription>
    </Alert>
  )
}

/** A quiet line: checking, paused, offline. */
export function QuietLine({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-[13px] text-muted-foreground">
      {children}
    </p>
  )
}
