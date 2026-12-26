import { Link } from '@tanstack/react-router'
import { type AccountLine, balanceBroughtForwardText, dueDateText } from '@vento/shared'
import { ENTRY, keepEntity } from '../journals/journals-table'
import { fxText } from '../journals/journals-words'
import { SourceLink, TAP } from '../journals/source-link'
import type { LedgerRow } from './ledger-rows'
import {
  accountLineDetails,
  balanceText,
  currencyBalanceText,
  lineAmountText,
  yearRollText,
} from './ledger-words'

type Props = { rows: readonly LedgerRow[]; caption: string; retained: boolean }

/**
 * Phones, and wherever the page is under 40rem: one list, a row per line, the date and entry over
 * the description, its amount with its side, and the balance after it. One bordered list rather than
 * a card per line keeps 50 lines scannable.
 */
export function LedgerCards({ rows, caption, retained }: Props) {
  return (
    <ul aria-label={caption} className="divide-y overflow-hidden rounded-xl border bg-card">
      {rows.map((row) =>
        row.kind === 'line' ? (
          <Card key={row.line.lineId} l={row.line} />
        ) : (
          <li
            key={row.kind === 'forward' ? 'forward' : row.key}
            className="bg-muted/50 px-3.5 py-2.5 text-[13px] text-muted-foreground tabular-nums"
          >
            {row.kind === 'forward'
              ? balanceBroughtForwardText(balanceText(row.amount))
              : yearRollText(row.start, retained)}
          </li>
        ),
      )}
    </ul>
  )
}

function Card({ l }: { l: AccountLine }) {
  const details = accountLineDetails(l)
  const own = currencyBalanceText(l.balance)
  return (
    <li className="relative px-3.5 py-3 text-[13px] transition-colors hover:bg-muted/50 has-[a:focus-visible]:bg-muted/50">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 tabular-nums">
          {dueDateText(l.entryDate)} ·{' '}
          <Link
            to={ENTRY}
            params={{ entryId: l.entryId }}
            search={keepEntity}
            preload="intent"
            // The whole row opens the entry (a tall tap target with no padding of its own).
            className="rounded-sm font-semibold text-link outline-hidden after:absolute after:inset-0 after:rounded-[inherit] hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            {l.number}
          </Link>
        </span>
        <span className="shrink-0 font-semibold tabular-nums">{lineAmountText(l)}</span>
      </div>
      <p className="[overflow-wrap:anywhere]">{l.description}</p>
      <p className="mt-0.5 text-muted-foreground text-xs [overflow-wrap:anywhere]">
        {/* Above the row's link, so the source still opens the source. */}
        <SourceLink target={l.source.target} className={`relative z-10 ${TAP}`}>
          {l.source.label}
        </SourceLink>
        {details.length > 0 && ` · ${details.join(' · ')}`}
      </p>
      {l.fx && (
        <p className="mt-0.5 text-muted-foreground text-xs tabular-nums">
          {fxText(l.currency, l.currencyAmount, l.fx)}
        </p>
      )}
      <p className="mt-1 flex justify-between gap-3 text-xs tabular-nums">
        <span className="text-muted-foreground">Balance</span>
        <span className="text-right">
          <span className="font-medium">{balanceText(l.balance.ngn)}</span>
          {own && <span className="block text-muted-foreground">{own}</span>}
        </span>
      </p>
    </li>
  )
}
