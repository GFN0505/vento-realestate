import { type Currency, moneyText, type OverdueRow, segmentLabel } from '@vento/shared'
import { lastContactLines, localTimeText, ngnBeside, plural } from './overdue-words'

/* An overdue row's cells, shared by the table and the phone cards. */

/**
 * Under the name: "Diaspora · UK" and the buyer's local time "4:12 pm in London", each whole on
 * its own line, so neither is cut off.
 */
export function BuyerFacts({ row }: { row: OverdueRow }) {
  const time = localTimeText(row.buyer.timeZone)
  return (
    <>
      <span className="block text-muted-foreground text-xs">{segmentLabel(row.buyer.segment)}</span>
      {time && <span className="block text-muted-foreground text-xs tabular-nums">{time}</span>}
    </>
  )
}

/** Last contact, then the promise under it: "Called 12 Dec" / "Promised 20 Dec". */
export function LastContact({ row }: { row: OverdueRow }) {
  const { first, promise } = lastContactLines(row)
  return (
    <span className="line-clamp-2 text-[13px]">
      {first}
      {promise && (
        <>
          <br />
          <span className="text-status-amber-fg">{promise}</span>
        </>
      )}
    </span>
  )
}

/** The amount whole, then "≈ ₦…" for a foreign one, then the instalments: none ever cut off. */
export function OverdueAmount({ row }: { row: OverdueRow }) {
  const beside = ngnBeside(row)
  return (
    <>
      <span className="block whitespace-nowrap font-medium tabular-nums">
        {moneyText(row.amount, row.currency as Currency)}
      </span>
      {beside && (
        <span className="block whitespace-nowrap text-muted-foreground text-xs tabular-nums">
          {beside}
        </span>
      )}
      <span className="block text-muted-foreground text-xs">{plural(row.rows, 'instalment')}</span>
    </>
  )
}
