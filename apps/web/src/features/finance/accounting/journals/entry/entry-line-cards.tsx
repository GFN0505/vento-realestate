import { type EntryDetail, type EntryLine, moneyText } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { AccountLedgerLink } from '../../ledger/account-ledger-link'
import { fxText } from '../journals-words'
import { TAP } from '../source-link'
import { lineDetails } from './entry-words'

/** A line's project, sale, buyer or vendor, other company, bank account, memo and rate. */
export function Details({ line }: { line: EntryLine }) {
  const parts = lineDetails(line)
  const fx = line.fx ? fxText(line.currency, line.currencyAmount, line.fx) : null
  if (parts.length === 0 && !fx) return null
  return (
    <span className="flex flex-col gap-0.5 [overflow-wrap:anywhere]">
      {parts.length > 0 && <span>{parts.join(' · ')}</span>}
      {fx && <span className="tabular-nums">{fx}</span>}
    </span>
  )
}

/** Phones: one card per line, its side and amount, the details folded under it. */
export function LineCards({ lines, e }: { lines: readonly EntryLine[]; e: EntryDetail }) {
  return (
    <ul aria-label="Lines" className="flex flex-col gap-2">
      {lines.map((l) => {
        const debit = !/^0+(\.0+)?$/.test(l.debit)
        const has = lineDetails(l).length > 0 || l.fx !== null
        return (
          <li key={l.position} className="rounded-xl border bg-card px-3.5 py-3 text-[13px]">
            <div className="flex items-start justify-between gap-3">
              <AccountLedgerLink
                entityId={e.entityId}
                accountId={l.account.id}
                on={e.entryDate}
                className={`min-w-0 ${TAP}`}
              >
                <span>
                  <span className="font-medium tabular-nums">{l.account.code}</span>{' '}
                  {l.account.name}
                </span>
              </AccountLedgerLink>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-semibold">
                  {moneyText(debit ? l.debit : l.credit, 'NGN')}
                </span>
                <span className="block text-muted-foreground text-xs">
                  {debit ? 'Debit' : 'Credit'}
                </span>
              </span>
            </div>
            {has && (
              <details className="group mt-1.5">
                <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-link text-xs outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring">
                  Details
                </summary>
                <div className="pb-1 text-muted-foreground text-xs">
                  <Details line={l} />
                </div>
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The entry's totals; on phones they stick above the tab bar. */
export function Totals({ e, sticky }: { e: EntryDetail; sticky?: boolean }) {
  return (
    <dl
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-3 text-[13px] tabular-nums',
        sticky && 'sticky bottom-[calc(var(--tabbar-height)+0.5rem)] z-10 shadow-sm',
      )}
    >
      <div>
        <dt className="text-muted-foreground text-xs">Debits</dt>
        <dd className="font-semibold">{moneyText(e.totals.debits, 'NGN')}</dd>
      </div>
      <div className="text-right">
        <dt className="text-muted-foreground text-xs">Credits</dt>
        <dd className="font-semibold">{moneyText(e.totals.credits, 'NGN')}</dd>
      </div>
    </dl>
  )
}
