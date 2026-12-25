import { Link } from '@tanstack/react-router'
import type { TrialBalance } from '@vento/shared'
import { LEDGER } from '../ledger/ledger-route'
import { balanceText } from '../ledger/ledger-words'
import { TbRowNotes } from './tb-row-notes'
import { ledgerSearch, type TbGroup, tbAmount } from './tb-words'

type Props = { tb: TrialBalance; groups: readonly TbGroup[] }

/** Phones: a card per account, its closing large and "Opening · Dr · Cr" under; class headings stick. */
export function TbCards({ tb, groups }: Props) {
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.cls} aria-labelledby={`tb-${g.cls}`} className="flex flex-col gap-2">
          <h2
            id={`tb-${g.cls}`}
            className="sticky top-(--topbar-height) z-10 bg-background py-1.5 font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]"
          >
            {g.label}
          </h2>
          <ul className="flex flex-col gap-2">
            {g.rows.map(({ row }) => (
              <li
                key={row.account.id}
                className="relative rounded-xl border bg-card px-3.5 py-3 text-[13px]"
              >
                <div className="flex items-start justify-between gap-3">
                  <Link
                    to={LEDGER}
                    search={ledgerSearch(tb, row.account.id)}
                    preload="intent"
                    className="min-w-0 rounded-sm text-link outline-hidden after:absolute after:inset-0 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere]"
                  >
                    <span className="font-medium tabular-nums">{row.account.code}</span>{' '}
                    {row.account.name}
                  </Link>
                  <span className="shrink-0 font-heading font-semibold text-[15px] tabular-nums">
                    {balanceText(row.closing)}
                  </span>
                </div>
                {/* Each figure keeps its words and amount together when the line wraps. */}
                <p className="mt-1 flex flex-wrap gap-x-1.5 text-muted-foreground text-xs tabular-nums">
                  <span className="whitespace-nowrap">Opening {balanceText(row.opening)}</span>
                  <span aria-hidden>·</span>
                  <span className="whitespace-nowrap">Dr {tbAmount(row.debits)}</span>
                  <span aria-hidden>·</span>
                  <span className="whitespace-nowrap">Cr {tbAmount(row.credits)}</span>
                </p>
                <TbRowNotes row={row} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
