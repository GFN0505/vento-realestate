import { Link } from '@tanstack/react-router'
import { type PoRow, PURCHASE_ORDER_STATUS_LABELS, type VendorDetail } from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { ClipboardListIcon, PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { phoneText } from '@/features/contacts/contact-words'
import { compactNaira, naira } from '@/features/projects/costs/money-words'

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
          {phoneText(v.phone)}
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
 * Purchase orders to this vendor on the viewer's projects (board ContractorProfile): the latest
 * 10, newest first, each opening its PO, with how many are open and what they hold.
 */
export function VendorPurchaseOrders({ vendor: v }: { vendor: VendorDetail }) {
  const { count, total } = v.openPos
  return (
    <section aria-labelledby="pos-title" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="pos-title"
        className="flex items-baseline justify-between gap-3 border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Purchase orders
        {count > 0 && (
          <span className="font-normal font-sans text-muted-foreground text-xs tabular-nums">
            {count === 1 ? '1 open' : `${count} open`} · {compactNaira(total)}
          </span>
        )}
      </h2>
      {v.recentPos.length === 0 ? (
        <div className="flex items-start gap-3 px-4 py-4 text-[13px] sm:px-5">
          <ClipboardListIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-pretty text-muted-foreground">
            No purchase orders to {v.name} on your projects yet.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y">
          {v.recentPos.map((po) => (
            <li key={po.id}>
              <Link
                to="/purchase-orders/$poId"
                params={{ poId: po.id }}
                preload="intent"
                className="flex min-h-12 items-center gap-3 px-4 py-2.5 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-[13px]">
                    <span className="font-semibold">{po.reference}</span> · {po.project.name}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {naira(po.total)} · {formatDate(po.poDate)}
                  </span>
                </span>
                <StatusBadge tone={poTone(po)}>{poLabel(po)}</StatusBadge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The PO's status on the profile (the procurement words stay in their own chunk). */
function poLabel(po: PoRow): string {
  if (po.status === 'draft') return po.waiting ? 'Waiting for approval' : 'Draft'
  return PURCHASE_ORDER_STATUS_LABELS[po.status]
}

function poTone(po: PoRow): StatusTone {
  if (po.status === 'draft') return po.waiting ? 'amber' : 'slate'
  return (
    {
      approved: 'blue',
      partially_received: 'amber',
      received: 'emerald',
      closed: 'slate',
      cancelled: 'rose',
    } as const
  )[po.status]
}
