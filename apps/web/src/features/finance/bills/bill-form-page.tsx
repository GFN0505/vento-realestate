import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type Bill, billBooksNotStartedMessage, billVendorArchivedMessage } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { uuidParam } from '@vento/ui/lib/search-params'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { BillForm } from './bill-form'
import { BillStart } from './bill-start'
import { billDraftQuery, unbilledQuery } from './bills-queries'
import { billsRoute } from './bills-route'
import type { BillsSearch } from './bills-search'
import { BILLS_COPY } from './bills-words'

const back =
  'inline-flex w-fit max-w-full items-center gap-1 truncate rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

type Props = {
  search?: BillsSearch & { entity?: string; vendor?: string }
  /** A draft's Edit. */
  bill?: Bill
  /** Someone saved the draft first: read it again and start the form from theirs. */
  onReload?: () => Promise<unknown>
}

/**
 * New bill (`/finance/bills/new`, the POCreate pattern; no board) and a draft's Edit. The company
 * (the top bar's, or picked here), then the vendor and where the lines come from (a PO with
 * goods received and not billed, or free lines), then the form. Everything it starts from is one
 * read (`bills.draft`), so nothing jumps. A company whose books haven't started gets the books'
 * words and no form (Q1).
 */
export function BillFormPage({ search = {}, bill, onReload }: Props) {
  const id = useId()
  const navigate = billsRoute.useNavigate()
  const current = useCurrentEntity()
  const access = useEffectiveAccess()
  const [free, setFree] = useState(false)
  // Where focus goes once the next step shows: after a vendor, its POs; after a PO, the lines.
  const [moved, setMoved] = useState<'from' | 'lines' | 'vendor' | null>(null)
  const [round, setRound] = useState(0)
  const entityId =
    bill?.entityId ?? uuidParam(search.entity) ?? (current.locked ? current.entity?.id : undefined)
  const vendorId = bill?.vendor.id ?? search.vendor
  const poId = bill ? undefined : search.po
  const editPo = bill?.match?.purchaseOrder.id
  const ready = entityId !== undefined || poId !== undefined
  const draft = useQuery({
    ...billDraftQuery({
      entityId: poId ? undefined : entityId,
      vendorId,
      po: poId,
      billId: bill?.id,
    }),
    enabled: ready,
  })
  const goods = useQuery({ ...unbilledQuery(editPo ?? '', bill?.id), enabled: Boolean(editPo) })
  const title = bill ? `Edit ${bill.number}` : BILLS_COPY.newBill
  usePageTitle(title, { module: 'finance' })
  const d = draft.data && !draft.isPlaceholderData ? draft.data : undefined
  const pick = (patch: Partial<BillsSearch & { entity?: string; vendor?: string }>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })

  let body: ReactNode
  if (!can(access.permissions, 'finance', 'create')) {
    body = <Note>Only finance can record bills. Ask your organization owner.</Note>
  } else if (!ready) {
    body =
      current.status === 'pending' ? (
        <FormSkeleton />
      ) : (
        <div className="flex max-w-md flex-col gap-2 rounded-[10px] border bg-card p-4 sm:p-5">
          <label htmlFor={`${id}-company`} className="font-semibold text-sm">
            Which company is the bill for?
          </label>
          <NativeSelect
            id={`${id}-company`}
            value=""
            onChange={(e) => e.target.value && current.select(e.target.value)}
          >
            <option value="">Choose a company</option>
            {current.options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <p className="text-muted-foreground text-xs">
            Bills are numbered and booked per company, in its books.
          </p>
        </div>
      )
  } else if (draft.isError || goods.isError) {
    body = (
      <Note>
        The bill's details couldn't load. Check your connection and try again.
        <Button
          variant="outline"
          onClick={() => {
            if (draft.isError) void draft.refetch()
            if (goods.isError) void goods.refetch()
          }}
          className="mt-3 max-md:h-11"
        >
          Try again
        </Button>
      </Note>
    )
  } else if (!d || (editPo && !goods.data)) {
    body = <FormSkeleton />
  } else if (d.books === 'not_started' || d.books === 'sent') {
    body = (
      <Note>
        {billBooksNotStartedMessage(d.companyName)}
        <Link
          to="/finance/accounting/books"
          search={{ entity: d.entityId }}
          className="mt-2 rounded-sm font-semibold text-link underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
        >
          Open Books settings
        </Link>
      </Note>
    )
  } else if (d.vendor?.archived && !bill) {
    body = <Note>{billVendorArchivedMessage(d.vendor.name)}</Note>
  } else if (!bill && (!d.vendor || (!d.purchaseOrder && !free))) {
    body = (
      <BillStart
        draft={d}
        focus={moved === 'from' || moved === 'vendor' ? moved : null}
        onVendor={(vendor) => {
          setMoved(vendor ? 'from' : 'vendor')
          pick({ vendor: vendor || undefined, po: undefined })
        }}
        onPo={(po) => {
          setMoved('lines')
          pick({ po })
        }}
        onFree={() => {
          setMoved('lines')
          setFree(true)
        }}
      />
    )
  } else if (d.vendor) {
    body = (
      <BillForm
        vendor={d.vendor}
        key={`${d.entityId}:${d.vendor?.id ?? ''}:${d.purchaseOrder?.purchaseOrder.id ?? ''}:${round}`}
        draft={d}
        focusLines={moved === 'lines'}
        goods={bill ? (goods.data ?? null) : d.purchaseOrder}
        bill={bill}
        onChangeStart={
          bill
            ? null
            : () => {
                setFree(false)
                setMoved('vendor')
                pick({ vendor: undefined, po: undefined })
              }
        }
        onReload={
          onReload &&
          (() => {
            void onReload().then(() => setRound((r) => r + 1))
          })
        }
      />
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-28 md:pb-0">
      {bill ? (
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: bill.id }}
          search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
          className={back}
        >
          <ArrowLeftIcon aria-hidden className="size-4" />
          {bill.number}
        </Link>
      ) : (
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: undefined }}
          search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
          className={back}
        >
          <ArrowLeftIcon aria-hidden className="size-4" />
          {BILLS_COPY.title}
        </Link>
      )}
      <header className="flex flex-col gap-1">
        <h1
          tabIndex={-1}
          className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
        >
          {title}
        </h1>
        {d && <p className="text-[13px] text-muted-foreground">{d.companyName}</p>}
      </header>
      {body}
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col items-start rounded-[10px] border bg-card p-5 text-sm text-muted-foreground"
    >
      {children}
    </div>
  )
}

function FormSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-28 rounded-[10px]" />
      <Skeleton className="h-56 rounded-[10px]" />
      <Skeleton className="h-40 rounded-[10px]" />
    </div>
  )
}
