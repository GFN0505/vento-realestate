import { NEVER_REVALUED_NOTE, type RevaluationUnit } from '@vento/shared'
import { ChevronRightIcon, InfoIcon } from 'lucide-react'
import { BalanceCards } from './balance-cards'
import { BalancesTable } from './balances-table'
import { REVALUATION_COPY, unchangedText } from './revaluation-words'

const isUnchanged = (u: RevaluationUnit) =>
  u.difference !== null && /^-?0(\.0+)?$/.test(u.difference)

/**
 * Every foreign balance on the date: what moves first, those already at the rate folded under
 * "4 balances already at this rate", and the note on what is never revalued.
 */
export function BalancesSection({
  units,
  phone,
}: {
  units: readonly RevaluationUnit[]
  phone: boolean
}) {
  // Unchanged ones fold away only beside some that move; with nothing moving they're the list.
  const anyMove = units.some((u) => !isUnchanged(u))
  const moving = anyMove ? units.filter((u) => !isUnchanged(u)) : units
  const still = anyMove ? units.filter(isUnchanged) : []
  const List = phone ? BalanceCards : BalancesTable
  return (
    <section
      aria-labelledby="reval-balances"
      className="overflow-hidden rounded-[12px] border bg-card"
    >
      <h2
        id="reval-balances"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        {REVALUATION_COPY.balances}
      </h2>
      {units.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground sm:px-5">
          {REVALUATION_COPY.noBalances}
        </p>
      ) : (
        <>
          {moving.length > 0 && <List units={moving} label={REVALUATION_COPY.balances} />}
          {still.length > 0 && (
            // Its own rule only under moving balances: right below the heading it would double.
            <details className={moving.length > 0 ? 'group border-t' : 'group'}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 px-4 font-medium text-[13px] text-link outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 sm:px-5 [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                />
                {unchangedText(still.length)}
              </summary>
              <List units={still} label={unchangedText(still.length)} />
            </details>
          )}
        </>
      )}
      <p className="flex gap-2 border-t bg-muted/30 px-4 py-3 text-[13px] text-muted-foreground sm:px-5">
        <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        {NEVER_REVALUED_NOTE}
      </p>
    </section>
  )
}
