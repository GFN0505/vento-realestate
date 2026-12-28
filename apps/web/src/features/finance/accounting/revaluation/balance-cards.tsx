import type { RevaluationUnit } from '@vento/shared'
import { AccountName } from './account-name'
import { ClosingRate } from './balances-table'
import { Difference } from './difference'
import { balanceText, nairaText } from './revaluation-words'

/**
 * Phones (plan §7): one card per balance, the difference on top, then the account, its balance
 * and the naira before and after at the closing rate.
 */
export function BalanceCards({
  units,
  label,
}: {
  units: readonly RevaluationUnit[]
  label: string
}) {
  return (
    <ul aria-label={label} className="flex flex-col divide-y">
      {units.map((u) => (
        <li key={u.key} className="flex flex-col gap-1.5 px-4 py-3">
          {u.difference !== null && (
            <Difference amount={u.difference} className="justify-start text-[15px]" />
          )}
          <span className="font-medium text-sm [overflow-wrap:anywhere]">
            <AccountName label={u.accountLabel} />
          </span>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[13px] tabular-nums">
            <dt className="text-muted-foreground">Balance</dt>
            <dd className="text-right">{balanceText(u)}</dd>
            <dt className="text-muted-foreground">Carrying</dt>
            <dd className="text-right">{nairaText(u.carryingNgn)}</dd>
            <dt className="text-muted-foreground">Closing rate</dt>
            <dd className="flex justify-end text-right">
              <ClosingRate u={u} />
            </dd>
            <dt className="text-muted-foreground">New</dt>
            <dd className="text-right font-medium">
              {u.newNgn === null ? '–' : nairaText(u.newNgn)}
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  )
}
