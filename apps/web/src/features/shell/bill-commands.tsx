import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { CommandGroup, CommandHint, CommandItem } from '@vento/ui/ui/command'
import {
  BanknoteIcon,
  FilePlusIcon,
  LoaderCircleIcon,
  ReceiptTextIcon,
  WalletIcon,
} from 'lucide-react'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const FOUND = 5
const BILL_ROUTE = '/_app/_shell/finance/bills/{-$billId}'

/** The bill's id when ⌘K was opened on one: Record payment then opens its sheet. */
function useBillPageId(): string | undefined {
  return useRouterState({
    select: (s) => {
      const id = s.matches.find((m) => m.routeId === BILL_ROUTE)?.params.billId
      return id && isUuid(id) ? id : undefined
    },
  })
}

/** "BILL-0001", "bill 1", "BUA-INV-55821": what's worth asking the server for (a digit in it). */
export function billSearchOf(search: string): string | null {
  const q = search.trim()
  const bill = /^bill[\s-]?(\d{1,6})$/i.exec(q)
  if (bill?.[1]) return `BILL-${bill[1].padStart(4, '0')}`
  return q.length >= 3 && /\d/.test(q) ? q : null
}

type Props = {
  search: string
  close: () => void
  /** Finance create: New bill, Record bill payment. */
  canCreate: boolean
}

/**
 * Bills in ⌘K (Finance slice 8): **New bill** (Finance create), **Record bill payment** (slice 9:
 * on a bill that can be paid, its sheet; elsewhere Bills to pay with "Pick a bill to pay"),
 * **Go to Bills to pay**, and bills the server finds by bill or invoice number ("BILL-0001 · BUA
 * Cement"). The caller shows it only with `finance.vendor_bills` and company-wide access.
 */
export function BillCommands({ search, close, canCreate }: Props) {
  const router = useRouter()
  const billId = useBillPageId()
  // The page's own read (already cached): only a bill that can be paid offers its sheet.
  const onBill = useQuery({
    ...orpc.finance.bills.get.queryOptions({ input: { id: billId ?? '' }, staleTime: 30_000 }),
    enabled: canCreate && billId !== undefined,
  }).data
  const typed = billSearchOf(search)
  const q = useDebouncedValue(typed, 200)
  const results = useQuery({
    ...orpc.finance.bills.list.queryOptions({
      input: { search: q ?? '', chip: 'all', page: 1, pageSize: FOUND },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled: q !== null,
  })
  const go = (fn: () => Promise<void>) => () => {
    close()
    void fn()
  }
  const bills = (billId?: string) =>
    router.navigate({
      to: '/finance/bills/{-$billId}',
      params: { billId },
      search: (prev) => ({ entity: prev.entity }),
    })
  const payHere = onBill?.can.pay === true ? onBill : undefined
  const recordPayment = () =>
    payHere
      ? router.navigate({
          to: '/finance/bills/{-$billId}',
          params: { billId: payHere.id },
          search: (prev) => ({ entity: prev.entity, sheet: 'pay' }),
        })
      : router.navigate({
          to: '/finance/bills/{-$billId}',
          params: { billId: undefined },
          search: (prev) => ({ entity: prev.entity, pick: 'pay' }),
        })
  const items = typed !== null ? (results.data?.items ?? []) : []
  const searching =
    typed !== null && (q !== typed || (results.isFetching && results.isPlaceholderData))
  return (
    <>
      <CommandGroup heading="Bills">
        {canCreate && (
          <CommandItem
            value="finance:new-bill"
            keywords={['New bill', 'record bill vendor invoice supplier contractor payable']}
            onSelect={go(() => bills('new'))}
          >
            <FilePlusIcon aria-hidden />
            New bill
          </CommandItem>
        )}
        {canCreate && (
          <CommandItem
            value="finance:record-bill-payment"
            keywords={[
              payHere ? `Record payment ${payHere.number}` : 'Record bill payment',
              'pay bill vendor supplier contractor WHT transfer paid',
            ]}
            onSelect={go(recordPayment)}
          >
            <BanknoteIcon aria-hidden />
            {payHere ? 'Record payment' : 'Record bill payment'}
            {payHere && <CommandHint>{payHere.number}</CommandHint>}
          </CommandItem>
        )}
        <CommandItem
          value="finance:bills"
          keywords={['Go to Bills to pay', 'vendor invoices payables owe suppliers due']}
          onSelect={go(() => bills())}
        >
          <WalletIcon aria-hidden />
          Go to Bills to pay
        </CommandItem>
      </CommandGroup>
      {(items.length > 0 || searching) && (
        <CommandGroup heading="Bills found">
          {searching && items.length === 0 && (
            <CommandItem
              value="bill:searching"
              keywords={[search.trim()]}
              disabled
              className="text-muted-foreground"
            >
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              Searching bills…
            </CommandItem>
          )}
          {items.map((b) => (
            <CommandItem
              key={b.id}
              value={`bill:${b.id}`}
              keywords={[`${b.number} ${b.vendor.name} ${b.invoiceNumber}`, search.trim()]}
              className={searching ? 'opacity-60' : undefined}
              onSelect={go(() => bills(b.id))}
            >
              <ReceiptTextIcon aria-hidden />
              <span className="truncate">
                {b.number} · {b.vendor.name}
              </span>
              <CommandHint>{b.invoiceNumber}</CommandHint>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  )
}
