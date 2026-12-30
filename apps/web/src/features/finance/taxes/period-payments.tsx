import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  moneyText,
  PERIOD_PAYMENT_FILTERS,
  type PeriodPayment,
  WHT_CATEGORY_LABELS,
  type WhtPeriodKey,
  whtRatePercent,
} from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { periodPaymentsQuery, TAX_PAYMENTS_PAGE_SIZE } from './taxes-queries'
import type { PaymentsFilter } from './taxes-search'
import { TAXES_COPY } from './taxes-words'

type Filter = (typeof PERIOD_PAYMENT_FILTERS)[number]
const FILTER_LABELS: Readonly<Record<Filter, string>> = {
  all: 'All',
  left: 'Left to remit',
  remitted: 'Remitted',
}
// The server's filters, All first as the chips read.
const FILTERS = (['all', ...PERIOD_PAYMENT_FILTERS.filter((f) => f !== 'all')] as Filter[]).map(
  (value) => ({ value, label: FILTER_LABELS[value] }),
)

const billLink =
  'whitespace-nowrap rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3'

type Props = {
  id: string
  periodKey: WhtPeriodKey
  filter?: PaymentsFilter
  page: number
  onFilter: (filter: PaymentsFilter | undefined) => void
  onPage: (page: number) => void
}

/** "2% on ₦19,600,000.00 · supply of goods", "4% on ₦400,000.00 · other services · doubled: no TIN". */
const lineText = (l: PeriodPayment['lines'][number]) =>
  `${whtRatePercent(l.rate)} on ${moneyText(l.base, 'NGN')} · ${WHT_CATEGORY_LABELS[l.category].toLowerCase()}${l.doubled ? ' · doubled: no TIN' : ''}`

/**
 * The payments behind a period (plan §7 "Show payments"): paid on, the bill, the vendor and the
 * TIN as Taxes may show it (a person's last 4), each WHT line's category and rate on its base,
 * the WHT and the credit note once remitted. *Left to remit* · *Remitted* · *All*, paged.
 */
export function PeriodPayments({ id, periodKey, filter, page, onFilter, onPage }: Props) {
  const query = useQuery(
    periodPaymentsQuery({
      ...periodKey,
      filter: filter ?? 'all',
      page,
      pageSize: TAX_PAYMENTS_PAGE_SIZE,
    }),
  )
  const data = query.data
  return (
    <div id={id} className="flex flex-col gap-3 border-t pt-3">
      <FilterChips
        label="Payments"
        chips={FILTERS}
        value={filter ?? 'all'}
        onChange={(next) => onFilter(next === 'all' ? undefined : next)}
        className="flex-wrap"
      />
      {query.isError && !data ? (
        <div className="flex flex-col items-start gap-2 text-[13px]">
          <p role="alert" className="text-muted-foreground">
            {TAXES_COPY.paymentsError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{TAXES_COPY.noPayments}</p>
      ) : (
        <ul
          aria-label="Payments"
          aria-busy={query.isPlaceholderData || undefined}
          className={cn(
            'flex flex-col divide-y rounded-lg border',
            query.isPlaceholderData && 'opacity-60',
          )}
        >
          {data.items.map((p) => (
            <Payment key={p.paymentId} payment={p} />
          ))}
        </ul>
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={TAX_PAYMENTS_PAGE_SIZE}
          total={data.total}
          onPage={onPage}
        />
      )}
    </div>
  )
}

function Payment({ payment: p }: { payment: PeriodPayment }) {
  return (
    // Columns only once the card itself is wide enough (it sits two to a row on wide screens).
    <li className="@container px-3 py-2.5 text-[13px]">
      <div className="grid gap-x-4 gap-y-1 @xl:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1.3fr)_auto]">
        <span className="text-muted-foreground tabular-nums">{formatDate(p.paidOn)}</span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium" title={p.vendor.name}>
            {p.vendor.name}
          </span>
          <span className="text-muted-foreground text-xs tabular-nums">
            TIN {p.vendor.tin === 'No TIN' ? 'not on file' : p.vendor.tin} ·{' '}
            <Link
              to="/finance/bills/{-$billId}"
              params={{ billId: p.bill.id }}
              search={(prev) => ({ entity: prev.entity })}
              preload="intent"
              className={billLink}
            >
              {p.bill.number}
            </Link>
          </span>
        </span>
        <ul className="flex flex-col text-muted-foreground tabular-nums">
          {p.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two lines can match in every figure; the order is fixed.
            <li key={`${i}-${l.category}-${l.rate}-${l.base}`}>{lineText(l)}</li>
          ))}
        </ul>
        <span className="flex flex-col @xl:items-end">
          <span className="font-semibold tabular-nums">{moneyText(p.wht, 'NGN')}</span>
          <span className="text-muted-foreground text-xs">
            {p.reversalWaiting
              ? 'Reversal waiting'
              : p.creditNote
                ? `${p.creditNote.number}${p.creditNote.cancelled ? ' · cancelled' : ''}`
                : 'Left to remit'}
          </span>
        </span>
      </div>
    </li>
  )
}
