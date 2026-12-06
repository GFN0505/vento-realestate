import type { VendorDetail } from '@vento/shared'
import { ClipboardListIcon, PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { compactNaira } from '@/features/projects/costs/money-words'

const link =
  'font-medium text-link underline-offset-4 hover:underline max-md:-my-3 max-md:inline-block max-md:py-3'

/**
 * Details (in place of the board's **Contact** button): how to reach them and how they're paid.
 * Phone and email are links, so a tap on site calls or writes. Only what's known shows; those
 * who can edit get **Add details** for the rest.
 */
export function VendorDetails({
  vendor: v,
  onAdd,
}: {
  vendor: VendorDetail
  onAdd: (() => void) | null
}) {
  const all: { label: string; value: ReactNode }[] = [
    {
      label: 'Phone',
      value: v.phone && (
        <a href={`tel:${v.phone.replace(/[^\d+]/g, '')}`} className={`${link} tabular-nums`}>
          {v.phone}
        </a>
      ),
    },
    {
      label: 'Email',
      value: v.email && (
        <a href={`mailto:${v.email}`} className={`${link} break-all`}>
          {v.email}
        </a>
      ),
    },
    { label: 'Address', value: v.address },
    { label: 'Payment terms', value: v.paymentTerms },
    {
      label: 'VAT',
      value: v.vatRegistered ? 'Registered: VAT is added to their POs' : 'Not registered',
    },
  ]
  const rows = all.filter((r) => r.value)
  const missing = all.length - rows.length
  return (
    <section
      aria-labelledby="details-title"
      className="flex flex-col rounded-[10px] border bg-card"
    >
      <h2
        id="details-title"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Details
      </h2>
      <dl className="flex flex-col divide-y px-4 sm:px-5">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4 py-2.5 text-[13px]">
            <dt className="shrink-0 text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 whitespace-pre-line text-right">{r.value}</dd>
          </div>
        ))}
      </dl>
      {onAdd && missing > 0 && (
        <div className="border-t px-4 py-2 sm:px-5">
          <Button variant="ghost" size="sm" onClick={onAdd} className="-ml-2 max-md:h-11">
            <PlusIcon aria-hidden />
            Add details
          </Button>
        </div>
      )}
    </section>
  )
}

/**
 * Purchase orders to this vendor on the viewer's projects. Purchase orders arrive with the next
 * part of this slice; until then the card says what will show here, from the open POs the list
 * already counts.
 */
export function VendorPurchaseOrders({ vendor: v }: { vendor: VendorDetail }) {
  const { count, total } = v.openPos
  return (
    <section aria-labelledby="pos-title" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="pos-title"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Purchase orders
      </h2>
      <div className="flex items-start gap-3 px-4 py-4 text-[13px] sm:px-5">
        <ClipboardListIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="text-pretty text-muted-foreground">
          {count === 0
            ? `No purchase orders to ${v.name} on your projects yet.`
            : `${count === 1 ? '1 open PO' : `${count} open POs`} · ${compactNaira(total)}`}
        </p>
      </div>
    </section>
  )
}
