import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Bill, BillPayStart } from '@vento/shared'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { BanknoteIcon } from 'lucide-react'
import { useRef } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { PayBillForm } from './pay-bill-form'
import type { PayBillProps } from './pay-bill-lazy'
import { PAY_COPY } from './pay-words'
import { payStartQuery } from './use-pay-preview'

/** Back to Record payment when the sheet closes; once it's gone (paid), the title. */
function backToPay(event: Event) {
  const back =
    document.querySelector<HTMLElement>('[data-bill-pay]') ??
    document.querySelector<HTMLElement>('main h1')
  if (!back) return
  event.preventDefault()
  back.focus()
}

/**
 * Record payment (board VendorBill's pay sheet, Finance slice 9 plan §7): "Pay BUA Distributors
 * Ltd", what to settle, the day, the account and its reference, then the WHT the server works
 * out and **Pay ₦20,678,000.00**. Full screen on phones with the button stuck to the bottom.
 * Closing with anything typed asks first. In the address (`?sheet=pay`), so Back closes it.
 */
export function PayBillSheet({ open, bill, onClose }: PayBillProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(open)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      {open && (
        <SheetFrame
          height={height}
          className="sm:w-[min(100vw,560px)]"
          title={`Pay ${bill.vendor.name}`}
          description={`${bill.number} · ${bill.invoiceNumber} · ${bill.companyName}`}
          lead={<BanknoteIcon aria-hidden className="size-5 text-muted-foreground" />}
          onOpenAutoFocus={(event) => {
            // The title first: the form moves to the amount on desktop once it's there, and on
            // phones the keyboard stays down until they tap.
            event.preventDefault()
            ;(event.currentTarget as HTMLElement)
              .querySelector<HTMLElement>('[data-slot="sheet-title"]')
              ?.focus()
          }}
          onCloseAutoFocus={backToPay}
        >
          <Body bill={bill} guard={guard} onClose={onClose} />
        </SheetFrame>
      )}
    </Sheet>
  )
}

function Body({ bill, guard, onClose }: { bill: Bill; guard: Guard; onClose: () => void }) {
  const start = useQuery(payStartQuery(bill.id))
  const data = start.data
  if (start.isError && !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-[13px]">
          {PAY_COPY.startError}
        </p>
        <Button
          variant="outline"
          onClick={() => void start.refetch()}
          disabled={start.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        <Skeleton className="h-11 w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_11rem]">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    )
  }
  if (data.blocked) return <Blocked start={data} onClose={onClose} />
  if (data.accounts.length === 0) return <NoAccount company={data.companyName} />
  return <PayBillForm key={data.billId} start={data} guard={guard} onClose={onClose} />
}

/** A void waiting, a bill not payable, books locked through today: the words, not the form. */
function Blocked({ start, onClose }: { start: BillPayStart; onClose: () => void }) {
  const access = useEffectiveAccess()
  const blocked = start.blocked
  if (!blocked) return null
  return (
    <div className="flex flex-col items-start gap-3 text-[13px] leading-relaxed">
      <p role="alert" className="text-pretty">
        {blocked.message}
      </p>
      <div className="flex flex-wrap gap-2">
        {blocked.requestId && access.approvals === true && (
          <Button asChild variant="outline" className="max-md:h-11">
            <Link to="/approvals" search={{ id: blocked.requestId }}>
              See the request
            </Link>
          </Button>
        )}
        <Button variant="ghost" onClick={onClose} className="max-md:h-11">
          Close
        </Button>
      </div>
    </div>
  )
}

function NoAccount({ company }: { company: string }) {
  const edits = can(useEffectiveAccess().permissions, 'finance', 'edit')
  return (
    <div className="flex flex-col items-start gap-3 text-[13px] leading-relaxed">
      <p role="alert" className="text-pretty">
        {company} has no NGN bank account to pay from.{' '}
        {edits
          ? 'Add one, and switch off “Shown on letters and reminders” if buyers shouldn’t pay into it.'
          : 'Ask someone in Finance who manages bank accounts to add one.'}
      </p>
      {edits && (
        <Button asChild variant="outline" className="max-md:h-11">
          <Link to="/finance/bank-accounts" search={(prev) => ({ entity: prev.entity })}>
            Open Bank accounts
          </Link>
        </Button>
      )}
    </div>
  )
}
