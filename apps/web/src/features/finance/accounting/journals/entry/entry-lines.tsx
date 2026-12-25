import { useQuery } from '@tanstack/react-query'
import { type EntryDetail, type EntryLine, moneyText } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { AccountLedgerLink } from '../../ledger/account-ledger-link'
import { useNarrow } from '../../use-narrow'
import { ENTRY_LINES_PAGE_SIZE, entryLinesQuery } from '../journals-queries'
import { JOURNALS_COPY, linesRangeText } from '../journals-words'
import { Details, LineCards, Totals } from './entry-line-cards'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-top first:pl-5 last:pr-5'

// ₦99,999,999,999.99 fits w-44 on one line; money never wraps or clips.
const MONEY = 'whitespace-nowrap text-right font-medium tabular-nums'

const amount = (v: string) => (/^0+(\.0+)?$/.test(v) ? '' : moneyText(v, 'NGN'))

type Props = { e: EntryDetail; page: number; onPage: (page: number) => void }

/**
 * The entry's lines (plan §7): # · Account (its details under it) · Debit · Credit, with the
 * totals. 100 a
 * page: the opening entry can hold 10,000+, so it says "Lines 1–100 of 10,214" with pages. On
 * phones, and wherever the section is under 40rem, each line is a card with its details folded;
 * on phones the totals stick to the foot.
 */
export function EntryLines({ e, page, onPage }: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  // Two w-44 money columns need room beside the account: below 40rem the lines are cards.
  const width = useNarrow(640)
  const cards = phone || width.narrow
  const lines = useQuery(entryLinesQuery(e.id, page))
  const data = lines.data
  const paged = e.lineCount > ENTRY_LINES_PAGE_SIZE
  return (
    <section ref={width.ref} aria-labelledby="entry-lines" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="entry-lines" className="font-heading font-semibold text-lg">
          Lines
        </h2>
        {paged && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {linesRangeText(page, ENTRY_LINES_PAGE_SIZE, e.lineCount)}
          </span>
        )}
      </div>
      <div
        aria-busy={lines.isFetching || undefined}
        className={cn(
          'transition-opacity duration-150',
          lines.isPlaceholderData && lines.isFetching && 'opacity-60',
        )}
      >
        {lines.isError && !data ? (
          <LoadError
            message={JOURNALS_COPY.linesLoadError}
            onRetry={() => void lines.refetch()}
            retrying={lines.isFetching}
          />
        ) : !data ? (
          <LinesSkeleton rows={Math.min(e.lineCount, 6)} />
        ) : cards ? (
          <LineCards lines={data.items} e={e} />
        ) : (
          <LinesTable lines={data.items} e={e} />
        )}
      </div>
      {cards && <Totals e={e} sticky={phone} />}
      {paged && (
        <nav aria-label="Pages of lines" className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            className="max-md:h-11"
          >
            <ChevronLeftIcon aria-hidden />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page * ENTRY_LINES_PAGE_SIZE >= e.lineCount}
            onClick={() => onPage(page + 1)}
            className="max-md:h-11"
          >
            Next
            <ChevronRightIcon aria-hidden />
          </Button>
        </nav>
      )}
    </section>
  )
}

function LinesTable({ lines, e }: { lines: readonly EntryLine[]; e: EntryDetail }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Lines of {e.number}</caption>
        <colgroup>
          <col className="w-14" />
          <col />
          <col className="w-44" />
          <col className="w-44" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              #
            </th>
            <th scope="col" className={th}>
              Account
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Debit
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Credit
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {lines.map((l) => (
            <tr key={l.position}>
              <td className={cn(td, 'text-muted-foreground tabular-nums')}>{l.position}</td>
              <td className={td}>
                <AccountLedgerLink
                  entityId={e.entityId}
                  accountId={l.account.id}
                  on={e.entryDate}
                  className="block [overflow-wrap:anywhere]"
                >
                  <span className="font-medium tabular-nums">{l.account.code}</span>{' '}
                  {l.account.name}
                </AccountLedgerLink>
                <span className="mt-0.5 block text-muted-foreground text-xs empty:hidden">
                  <Details line={l} />
                </span>
              </td>
              <td className={cn(td, MONEY)}>{amount(l.debit)}</td>
              <td className={cn(td, MONEY)}>{amount(l.credit)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t bg-muted/40">
          <tr>
            <th scope="row" colSpan={2} className={cn(td, 'text-left font-semibold')}>
              Total
            </th>
            <td className={cn(td, MONEY, 'font-semibold')}>{moneyText(e.totals.debits, 'NGN')}</td>
            <td className={cn(td, MONEY, 'font-semibold')}>{moneyText(e.totals.credits, 'NGN')}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function LinesSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {Array.from({ length: Math.max(rows, 2) }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholder rows
        <div key={i} className="flex h-12 items-center gap-6 border-b px-5 last:border-b-0">
          <Skeleton className="h-3.5 w-6" />
          <Skeleton className="h-3.5 w-[28%]" />
          <Skeleton className="ml-auto h-3.5 w-24" />
          <Skeleton className="h-3.5 w-[24%] max-md:hidden" />
        </div>
      ))}
    </div>
  )
}
