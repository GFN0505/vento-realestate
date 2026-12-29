import type { RevaluationUnit } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { rateText } from '../fx/fx-words'
import { AccountName } from './account-name'
import { Difference } from './difference'
import { balanceText, nairaText, REVALUATION_COPY, settledText } from './revaluation-words'
import { useScrollsSideways } from './use-scrolls-sideways'

const th =
  'h-10 px-2.5 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-2.5 py-3 align-top first:pl-5 last:pr-5'
/** Figures never wrap; the account's name does. */
const NUM = 'whitespace-nowrap'

/**
 * The foreign balances (tablets and computers; spec copy): Account · Balance · Carrying ₦ ·
 * Closing rate · New ₦ · Difference. Bank accounts first, then refunds payable per sale. The
 * closing rate's source and date sit under it; a paid balance reads "Paid in full · clears ₦0.01".
 * In Accounting's narrower column the balance sits under the account's name.
 */
export function BalancesTable({
  units,
  label,
}: {
  units: readonly RevaluationUnit[]
  label: string
}) {
  const { ref, scrolls } = useScrollsSideways<HTMLElement>()
  return (
    // A tab stop, and said to scroll, only when it does (a long name in a narrow column): a box
    // that scrolls sideways must be reachable by keyboard (WCAG 2.1.1).
    <section
      ref={ref}
      aria-label={scrolls ? `${label}, scrolls sideways` : undefined}
      tabIndex={scrolls ? 0 : undefined}
      className="@container overflow-x-auto outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      <table className="w-full text-sm">
        <caption className="sr-only">{label}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Account
            </th>
            <th scope="col" className={cn(th, 'hidden text-right @4xl:table-cell')}>
              Balance
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Carrying ₦
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Closing rate
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              New ₦
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Difference
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {units.map((u) => (
            <tr key={u.key} className="transition-colors hover:bg-muted/50">
              <td className={cn(td, 'min-w-36 [overflow-wrap:anywhere]')}>
                <span className="block font-medium">
                  <AccountName label={u.accountLabel} />
                </span>
                {/* Balance has its own column from 56rem; until then it sits here. */}
                <span className="block text-muted-foreground text-xs tabular-nums @4xl:hidden">
                  {balanceText(u)}
                </span>
              </td>
              <td className={cn(td, 'hidden text-right tabular-nums @4xl:table-cell', NUM)}>
                {balanceText(u)}
              </td>
              <td className={cn(td, 'text-right tabular-nums', NUM)}>{nairaText(u.carryingNgn)}</td>
              <td className={cn(td, 'text-right tabular-nums', NUM)}>
                <ClosingRate u={u} />
              </td>
              <td className={cn(td, 'text-right font-medium tabular-nums', NUM)}>
                {u.newNgn === null ? '–' : nairaText(u.newNgn)}
              </td>
              <td className={cn(td, 'text-right', NUM)}>
                {u.difference === null ? (
                  '–'
                ) : (
                  // The word goes under the amount so six columns fit Accounting's width.
                  <Difference amount={u.difference} stacked />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** The rate a unit moves at, with its source and date; a paid balance says it clears. */
export function ClosingRate({ u }: { u: RevaluationUnit }) {
  if (u.settled) {
    return (
      <span className="whitespace-normal text-[13px] text-muted-foreground">{settledText(u)}</span>
    )
  }
  if (!u.rate) return <span className="text-status-amber-fg">{REVALUATION_COPY.noRate}</span>
  return (
    <span className="flex flex-col items-end">
      <span>{rateText(u.rate.rate)}</span>
      <span className="text-muted-foreground text-xs">{u.rate.label}</span>
    </span>
  )
}
