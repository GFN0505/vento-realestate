import { Link } from '@tanstack/react-router'
import { type AccountLine, balanceBroughtForwardText, dueDateText } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ENTRY, keepEntity } from '../journals/journals-table'
import { fxText } from '../journals/journals-words'
import { SourceLink } from '../journals/source-link'
import { useNarrow } from '../use-narrow'
import type { LedgerRow } from './ledger-rows'
import {
  accountLineDetails,
  balanceText,
  currencyBalanceText,
  LEDGER_COPY,
  lineAmountText,
  sideAmount,
  yearRollText,
} from './ledger-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-top first:pl-5 last:pr-5'
// "₦612,480,150.00 Dr" fits its column on one line: money never wraps or clips.
const MONEY = 'whitespace-nowrap text-right tabular-nums text-[13px]'
// 56rem: below it Debit and Credit share one Amount column. Measured, not a container query: the
// brought-forward and year rows span every column, and a cell hidden by CSS still adds a column
// to the table's grid (an empty strip on the right).
const WIDE_PX = 896

type Props = { rows: readonly LedgerRow[]; caption: string; retained: boolean }

/**
 * The account's lines (tablets and computers): Date (the entry under it) · Description (source,
 * then sale, project and memo) · Debit · Credit · Balance. Columns follow the table's own width:
 * below 56rem, Debit and Credit share one Amount column with its side ("₦X Dr").
 */
export function LedgerTable({ rows, caption, retained }: Props) {
  const size = useNarrow(WIDE_PX)
  const wide = !size.narrow
  const span = wide ? 5 : 4
  return (
    <div ref={size.ref} className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={cn(th, 'w-32')}>
              Date<span className="sr-only"> · Entry</span>
            </th>
            <th scope="col" className={th}>
              Description
            </th>
            {wide ? (
              <>
                <th scope="col" className={cn(th, 'w-36 text-right')}>
                  Debit
                </th>
                <th scope="col" className={cn(th, 'w-36 text-right')}>
                  Credit
                </th>
              </>
            ) : (
              <th scope="col" className={cn(th, 'w-44 text-right')}>
                Amount
              </th>
            )}
            <th scope="col" className={cn(th, 'w-48 text-right')}>
              {LEDGER_COPY.balance}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) =>
            row.kind === 'line' ? (
              <Line key={row.line.lineId} l={row.line} wide={wide} />
            ) : row.kind === 'forward' ? (
              <tr key="forward" className="bg-muted/30">
                <th
                  scope="row"
                  colSpan={span}
                  className={cn(td, 'py-2.5 text-right font-medium text-[13px] tabular-nums')}
                >
                  {balanceBroughtForwardText(balanceText(row.amount))}
                </th>
              </tr>
            ) : (
              <tr key={row.key} className="bg-muted/30">
                <th
                  scope="row"
                  colSpan={span}
                  className={cn(td, 'py-2 text-left font-normal text-muted-foreground text-xs')}
                >
                  {yearRollText(row.start, retained)}
                </th>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  )
}

function Line({ l, wide }: { l: AccountLine; wide: boolean }) {
  const details = accountLineDetails(l)
  const fx = l.fx ? fxText(l.currency, l.currencyAmount, l.fx) : null
  const own = currencyBalanceText(l.balance)
  return (
    <tr className="transition-colors hover:bg-muted/50">
      <td className={td}>
        <span className="block whitespace-nowrap tabular-nums">{dueDateText(l.entryDate)}</span>
        <Link
          to={ENTRY}
          params={{ entryId: l.entryId }}
          search={keepEntity}
          preload="intent"
          className="mt-0.5 inline-block rounded-sm font-semibold text-link text-xs tabular-nums outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
        >
          {l.number}
        </Link>
      </td>
      <td className={td}>
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={l.description}>
          {l.description}
        </span>
        <span className="mt-0.5 block text-muted-foreground text-xs [overflow-wrap:anywhere]">
          <SourceLink target={l.source.target}>{l.source.label}</SourceLink>
          {details.length > 0 && ` · ${details.join(' · ')}`}
        </span>
        {fx && (
          <span className="mt-0.5 block text-muted-foreground text-xs tabular-nums">{fx}</span>
        )}
      </td>
      {wide ? (
        <>
          <td className={cn(td, MONEY)}>{sideAmount(l.debit)}</td>
          <td className={cn(td, MONEY)}>{sideAmount(l.credit)}</td>
        </>
      ) : (
        <td className={cn(td, MONEY)}>{lineAmountText(l)}</td>
      )}
      <td className={cn(td, MONEY)}>
        <span className="block font-medium">{balanceText(l.balance.ngn)}</span>
        {own && <span className="block text-muted-foreground text-xs">{own}</span>}
      </td>
    </tr>
  )
}
