import { Link } from '@tanstack/react-router'
import type { UnitDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { formatNaira } from '@vento/ui/lib/format-more'
import { LockIcon, MapPinIcon } from 'lucide-react'
import { blockedLine, needsParcelLine } from '../units/unit-words'

const link =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/** "List price ₦85,000,000.00", or "No price on Phase 2 prices", with where it comes from. */
export function ListPrice({ unit }: { unit: UnitDetail }) {
  const list = unit.currentList
  return (
    <div className="flex flex-col gap-0.5 rounded-[10px] border px-4 py-3">
      <span className="font-semibold text-muted-foreground text-xs">List price</span>
      {unit.listPrice ? (
        <>
          <span className="font-heading font-semibold text-xl tabular-nums">
            {formatNaira(unit.listPrice)}
          </span>
          {list && (
            <span className="text-muted-foreground text-xs">
              {unit.priceSource === 'unit' ? 'Its own price on ' : 'On '}
              {list.name} · from {formatDate(list.effectiveFrom)}
            </span>
          )}
        </>
      ) : (
        <span className="font-medium text-[15px] text-muted-foreground">
          {list ? `No price on ${list.name}` : 'No price list yet'}
        </span>
      )}
    </div>
  )
}

/**
 * What stops a sale, in place: Land's block (decision 0027) with **View parcel**, and a project
 * with no land linked yet.
 */
export function SaleBlockers({ unit, canViewLand }: { unit: UnitDetail; canViewLand: boolean }) {
  return (
    <>
      {unit.blocked && unit.block && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[10px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px]"
        >
          <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
          <p className="leading-snug">
            <span className="text-status-rose-fg">{blockedLine(unit.block)}</span>
            {canViewLand && unit.block.parcelId && (
              <>
                {' '}
                <Link
                  to="/land/$parcelId"
                  params={{ parcelId: unit.block.parcelId }}
                  className={link}
                >
                  View parcel
                </Link>
              </>
            )}
          </p>
        </div>
      )}
      {unit.needsParcel && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px]"
        >
          <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
          <p className="leading-snug">
            {needsParcelLine(unit.project.name)}{' '}
            <Link
              to="/projects/$projectId"
              params={{ projectId: unit.project.id }}
              search={{ sheet: 'parcel' }}
              className={link}
            >
              Link land
            </Link>
          </p>
        </div>
      )}
    </>
  )
}
