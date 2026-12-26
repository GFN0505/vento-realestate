import { earlierYearsText, OPENING_EQUITY_NOT_NIL, type TrialBalanceAccount } from '@vento/shared'
import { balanceText, currencyBalanceText } from '../ledger/ledger-words'
import { isZero } from './tb-words'

type Props = { row: TrialBalanceAccount }

/**
 * Under an account: a foreign bank account's own money, retained earnings' earlier years, and
 * the amber note when opening balance equity isn't nil.
 */
export function TbRowNotes({ row }: Props) {
  const own = row.currencyClosing
    ? currencyBalanceText({ ngn: row.closing, currency: row.currencyClosing })
    : null
  return (
    <>
      {own && (
        <span className="mt-0.5 block text-muted-foreground text-xs tabular-nums">{own}</span>
      )}
      {row.earlierYears !== null && !isZero(row.earlierYears) && (
        <span className="mt-0.5 block text-muted-foreground text-xs">
          {earlierYearsText(balanceText(row.earlierYears))}
        </span>
      )}
      {row.account.openingEquity && !isZero(row.closing) && (
        <span className="mt-0.5 block font-medium text-status-amber-fg text-xs">
          {OPENING_EQUITY_NOT_NIL}
        </span>
      )}
    </>
  )
}
