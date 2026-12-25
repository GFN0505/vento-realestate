import { dueDateText, moneyText, type WorkedOut, type WorkedOutKind } from '@vento/shared'
import { ChevronRightIcon, LockIcon } from 'lucide-react'
import { OPENING_COPY } from '../opening-words'

/** What each worked-out line was worked out from: "214 sales", "6 deliveries". */
const FROM: Readonly<Record<WorkedOutKind, [string, string]>> = {
  buyer_money_held: ['sale', 'sales'],
  buyer_charges_held: ['sale', 'sales'],
  refunds_payable: ['refund', 'refunds'],
  goods_not_billed: ['delivery', 'deliveries'],
}

/** "Buyer money held · worked out from 214 sales". */
export function workedOutTitle(w: Pick<WorkedOut, 'kind' | 'accountName' | 'count'>): string {
  return `${w.accountName} · worked out from ${fromText(w)}`
}

/** "1 sale", "214 sales". */
export function fromText(w: Pick<WorkedOut, 'kind' | 'count'>): string {
  const [one, many] = FROM[w.kind]
  return w.count === 1 ? `1 ${one}` : `${w.count.toLocaleString('en-NG')} ${many}`
}

/** "Your old books: ₦1,236,500,000.00 · difference stays on opening balance equity". */
export const oldBooksLine = (ngn: string) =>
  `Your old books: ${moneyText(ngn, 'NGN')} · difference stays on opening balance equity`

type Props = {
  lines: readonly WorkedOut[]
  startOn: string | null
  /** The imported file's own figures for these accounts, by code (the rows left out). */
  oldBooks: ReadonlyMap<string, string>
  onOpen: (kind: WorkedOutKind) => void
}

/**
 * Worked out by Vento Real Estate (plan §8, 0068): locked rows, each opening its detail. Credits,
 * with what foreign sales hold per currency.
 */
export function WorkedOutSection({ lines, startOn, oldBooks, onOpen }: Props) {
  return (
    <section
      aria-labelledby="worked-out-title"
      className="overflow-hidden rounded-[12px] border bg-card"
    >
      <div className="flex flex-col gap-0.5 border-b bg-muted/40 px-4 py-3 sm:px-5">
        <h2
          id="worked-out-title"
          className="flex items-center gap-2 font-heading font-semibold text-[14px]"
        >
          <LockIcon aria-hidden className="size-3.5 text-muted-foreground" />
          {OPENING_COPY.workedOutTitle}
        </h2>
        <p className="text-muted-foreground text-xs">{OPENING_COPY.workedOutHint}</p>
      </div>
      {lines.length === 0 ? (
        <p className="px-4 py-4 text-muted-foreground text-sm sm:px-5">
          Nothing to work out: no receipts, refunds or deliveries
          {startOn ? ` on or before ${dueDateText(startOn)}` : ''}.
        </p>
      ) : (
        <ul className="divide-y">
          {lines.map((w) => {
            const old = oldBooks.get(w.code)
            return (
              <li key={w.kind}>
                <button
                  type="button"
                  onClick={() => onOpen(w.kind)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 max-sm:flex-wrap sm:items-center sm:px-5"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm">
                      <span className="font-semibold tabular-nums">{w.code}</span>{' '}
                      {workedOutTitle(w)}
                    </span>
                    {old && (
                      <span className="text-muted-foreground text-xs">{oldBooksLine(old)}</span>
                    )}
                  </span>
                  <span className="flex flex-col items-end gap-0.5 tabular-nums max-sm:ml-auto">
                    <span className="font-medium text-sm">
                      <span className="sr-only">Credit </span>
                      {moneyText(w.ngn, 'NGN')}
                    </span>
                    {w.foreign.map((f) => (
                      <span key={f.currency} className="text-muted-foreground text-xs">
                        incl. {moneyText(f.amount, f.currency)}
                      </span>
                    ))}
                  </span>
                  <ChevronRightIcon
                    aria-hidden
                    className="size-4 shrink-0 self-center text-muted-foreground"
                  />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
