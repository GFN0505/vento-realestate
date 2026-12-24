import { Link } from '@tanstack/react-router'
import { hasHistory, type VendorRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { ChevronRightIcon } from 'lucide-react'
import { RegistrationCell, ScoreCell } from './vendor-cells'
import { openPosLine, rolesLine, tradesLine, vendorStatus } from './vendor-words'

/**
 * Phones (board ContractorsMobile): one card per vendor. Name and status; role and trades (as
 * the table); the registration; the score once there's history (the list explains the dash
 * once, under the cards) and open POs when there are any. A tap opens the profile.
 */
export function VendorsCards({ rows }: { rows: readonly VendorRow[] }) {
  return (
    <ul aria-label="Vendors and contractors" className="flex flex-col gap-2">
      {rows.map((v) => {
        const status = vendorStatus(v)
        return (
          <li key={v.id}>
            <Link
              to="/vendors/{-$vendorId}"
              params={{ vendorId: v.id }}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm">{v.name}</span>
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                </span>
                <span className="text-muted-foreground text-xs">
                  {rolesLine(v.roles)} · {tradesLine(v.trades)}
                </span>
                <RegistrationCell registration={v.registration} className="text-xs" />
                {hasHistory(v.scorecard) && (
                  <ScoreCell scorecard={v.scorecard} className="text-xs" />
                )}
                {v.openPos.count > 0 && (
                  <span className="text-xs tabular-nums">Open POs {openPosLine(v.openPos)}</span>
                )}
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
