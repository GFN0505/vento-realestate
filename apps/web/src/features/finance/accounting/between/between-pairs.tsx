import { Link } from '@tanstack/react-router'
import {
  type BetweenPair,
  type BetweenSide,
  betweenCantCompareText,
  monthStartOf,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import {
  amountText,
  BETWEEN_COPY,
  directionText,
  pairStatus,
  pairTitle,
  sideAccount,
  sideText,
} from './between-words'

/**
 * One block per pair (plan §7): "A and B" with *Agrees*, *Differs by …* or *Can't compare yet*,
 * then a row per company from its own books (the picked company first, as the server sends it):
 * the name with "due from B" muted under it, and the figure on the right, a link to that
 * company's ledger for the account up to the as-at day. Name left, figure right at every width.
 */
export function BetweenPairs({ pairs, asAt }: { pairs: readonly BetweenPair[]; asAt: string }) {
  return (
    <ul
      aria-label={BETWEEN_COPY.pairs}
      className="flex flex-col divide-y rounded-lg border bg-card"
    >
      {pairs.map((p) => {
        const status = pairStatus(p)
        const waitingFor = [p.a, p.b].find((s) => !s.started)
        return (
          <li key={`${p.a.id}-${p.b.id}`} className="flex flex-col gap-2.5 px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <p className="min-w-0 font-medium text-sm [overflow-wrap:anywhere]">{pairTitle(p)}</p>
              <StatusBadge tone={status.tone} className="shrink-0">
                {status.text}
              </StatusBadge>
            </div>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[13px]">
              <Side side={p.a} other={p.b.name} asAt={asAt} />
              <Side side={p.b} other={p.a.name} asAt={asAt} />
            </dl>
            {p.state === 'cant_compare' && waitingFor && (
              <p className="text-muted-foreground text-xs">
                {betweenCantCompareText(waitingFor.name)}
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Side({ side, other, asAt }: { side: BetweenSide; other: string; asAt: string }) {
  const account = sideAccount(side)
  return (
    <>
      <dt className="min-w-0">
        <span className="block [overflow-wrap:anywhere]">{side.name}</span>
        <span className="block text-muted-foreground text-xs">{directionText(side, other)}</span>
      </dt>
      <dd className="self-center text-right font-medium tabular-nums">
        {!side.started ? (
          <span className="text-muted-foreground">–</span>
        ) : account ? (
          <Link
            to="/finance/accounting/ledger"
            search={{ entity: side.id, account, from: monthStartOf(asAt), to: asAt }}
            preload="intent"
            aria-label={sideText(side, other)}
            className="inline-flex min-h-11 items-center rounded-sm text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-8"
          >
            {amountText(side.net)}
          </Link>
        ) : (
          amountText(side.net)
        )}
      </dd>
    </>
  )
}
