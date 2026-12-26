import { Link } from '@tanstack/react-router'
import type { TrialBalance } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { LEDGER } from '../ledger/ledger-route'
import { balanceText } from '../ledger/ledger-words'
import { useWidthStep } from '../use-narrow'
import { TbRowNotes } from './tb-row-notes'
import { ledgerSearch, movementText, TB_COPY, type TbGroup, tbAmount } from './tb-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-2.5 align-top first:pl-5 last:pr-5'
const MONEY = 'whitespace-nowrap text-right tabular-nums text-[13px]'
// The table's own width decides (42rem for Debits and Credits, 56rem for Opening): beside the
// sidebar and Accounting's section card a 1024 px screen leaves about 460 px, 1280 px about 715.
// Measured, not a container query: the class headings span every column, and a cell hidden by
// CSS still adds a column to the table's grid (an empty strip on the right).
const STEPS = [672, 896]
type Props = { tb: TrialBalance; groups: readonly TbGroup[] }

/**
 * Account (code and name, by class; bank children indented with their own money under) ·
 * Opening · Debits · Credits · Closing. Debits and Credits from 42rem, Opening from 56rem;
 * whatever has no column sits under the account ("Opening ₦X Dr · Dr ₦X · Cr ₦X"). One tbody per
 * class. The account opens its ledger for these days.
 */
export function TbTable({ tb, groups }: Props) {
  const size = useWidthStep(STEPS)
  // Not laid out yet (null) is the widest layout.
  const step = size.step ?? STEPS.length
  const move = step >= 1
  const open = step >= 2
  const span = 2 + (open ? 1 : 0) + (move ? 2 : 0)
  return (
    <div ref={size.ref} className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Trial balance of {tb.companyName}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Account
            </th>
            {open && (
              <th scope="col" className={cn(th, 'w-40 text-right')}>
                {TB_COPY.opening}
              </th>
            )}
            {move && (
              <>
                <th scope="col" className={cn(th, 'w-36 text-right')}>
                  {TB_COPY.debits}
                </th>
                <th scope="col" className={cn(th, 'w-36 text-right')}>
                  {TB_COPY.credits}
                </th>
              </>
            )}
            <th scope="col" className={cn(th, 'w-48 text-right')}>
              {TB_COPY.closing}
            </th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.cls} className="border-t first:border-t-0">
            <tr>
              <th
                scope="rowgroup"
                colSpan={span}
                className="bg-muted/20 px-5 pt-3 pb-1.5 text-left font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]"
              >
                {g.label}
              </th>
            </tr>
            {g.rows.map(({ row, child }) => (
              <tr
                key={row.account.id}
                className="relative border-t transition-colors hover:bg-muted/50"
              >
                <th scope="row" className={cn(td, 'text-left font-normal', child && 'pl-9!')}>
                  <Link
                    to={LEDGER}
                    search={ledgerSearch(tb, row.account.id)}
                    preload="intent"
                    className="rounded-sm text-link outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [overflow-wrap:anywhere]"
                  >
                    <span className="font-medium tabular-nums">{row.account.code}</span>{' '}
                    {row.account.name}
                  </Link>
                  {!open && (
                    <span className="mt-0.5 block text-muted-foreground text-xs tabular-nums">
                      {movementText(row, { opening: true, movement: !move })}
                    </span>
                  )}
                  <TbRowNotes row={row} />
                </th>
                {open && <td className={cn(td, MONEY)}>{balanceText(row.opening)}</td>}
                {move && (
                  <>
                    <td className={cn(td, MONEY)}>{tbAmount(row.debits)}</td>
                    <td className={cn(td, MONEY)}>{tbAmount(row.credits)}</td>
                  </>
                )}
                <td className={cn(td, MONEY, 'font-medium')}>{balanceText(row.closing)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  )
}
