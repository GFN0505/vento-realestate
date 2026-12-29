import { Link } from '@tanstack/react-router'
import {
  type BillDraft,
  Decimal,
  NO_TAX_ID_WHT_TEXT,
  quantityWithUnit,
  quantityWords,
  type VendorTaxSummary,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon, ListPlusIcon } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { ProcurementSteps } from '@/features/procurement/procurement-steps'
import { VendorPicker } from '@/features/vendors/vendor-picker'
import { taxIdLine } from './bill-vendor'

/** The two choices before the form; the form itself needs no strip. */
const START_STEPS = ['Vendor', 'Purchase order'] as const

const section = 'flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5'
const heading = 'font-heading font-semibold text-[15px]'
const inlineLink =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/** "Company · TIN ••••0001 · VAT registered"; a person's NIN; amber "No TIN" when it's missing. */
export function VendorTaxLine({ vendor }: { vendor: VendorTaxSummary }) {
  const tax = taxIdLine(vendor)
  return (
    <span className="text-muted-foreground text-xs tabular-nums">
      {vendor.kind === 'company' ? 'Company' : 'Person'} ·{' '}
      <span className={tax.missing ? 'font-semibold text-status-amber-fg' : undefined}>
        {tax.text}
      </span>
      {' · '}
      {vendor.vatRegistered ? 'VAT registered' : 'Not VAT registered'}
      {tax.missing && <span className="block">{NO_TAX_ID_WHT_TEXT}</span>}
    </span>
  )
}

/** "PO-0007 · Victoria Gardens · 800 of 2,000 bags not billed". */
function poLine(po: BillDraft['purchaseOrders'][number]): string {
  const left = po.unit
    ? `${quantityWords(po.available)} of ${quantityWithUnit(po.received, po.unit)} not billed`
    : `${new Decimal(po.available).toString()} items not billed`
  return `${po.projectName} · ${left}`
}

type Props = {
  draft: BillDraft
  /** Just moved here: focus the vendor field, or the first PO (else Add lines without a PO). */
  focus: 'vendor' | 'from' | null
  onVendor: (vendorId: string) => void
  onPo: (poId: string) => void
  onFree: () => void
}

/**
 * New bill's first two steps (the PO form's strip): the vendor, then where the lines come from:
 * one of the vendor's purchase orders with goods received and not billed, or **Add lines without
 * a PO**. Picking moves on at once.
 */
export function BillStart({ draft, focus, onVendor, onPo, onFree }: Props) {
  const id = useId()
  const [text, setText] = useState('')
  const vendor = draft.vendor
  const wanted =
    focus === 'from' && vendor ? 'from' : focus === 'vendor' && !vendor ? 'vendor' : null
  useEffect(() => {
    if (!wanted) return
    const target =
      wanted === 'vendor'
        ? document.getElementById(`${id}-pick`)
        : document.querySelector<HTMLElement>(`[data-bill-from="${id}"] button`)
    target?.focus()
  }, [wanted, id])
  return (
    <>
      <ProcurementSteps steps={START_STEPS} current={vendor ? 1 : 0} done={vendor ? 1 : 0} />
      <section aria-labelledby={`${id}-vendor`} className={section}>
        <h2 id={`${id}-vendor`} className={heading}>
          Vendor
        </h2>
        {vendor ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold text-sm">{vendor.name}</span>
              <VendorTaxLine vendor={vendor} />
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onVendor('')}
              className="max-md:h-11"
            >
              Change vendor
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-pick`} className="font-medium text-sm">
              Who sent the invoice?
            </label>
            <VendorPicker
              id={`${id}-pick`}
              text={text}
              onText={setText}
              vendor={null}
              onVendor={(v) => v && onVendor(v.id)}
              placeholder="Search vendors and contractors"
              noMatch={
                <>
                  No vendor called that. Add them under{' '}
                  <Link
                    to="/vendors/{-$vendorId}"
                    params={{ vendorId: undefined }}
                    className={inlineLink}
                  >
                    Vendors
                  </Link>
                  .
                </>
              }
            />
          </div>
        )}
      </section>
      {vendor && (
        <section aria-labelledby={`${id}-from`} data-bill-from={id} className={section}>
          <h2 id={`${id}-from`} className={heading}>
            From a purchase order
          </h2>
          {draft.purchaseOrders.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              {vendor.name} has no purchase orders in {draft.companyName} with goods received and
              not billed.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {draft.purchaseOrders.map((po) => (
                <li key={po.id}>
                  <button
                    type="button"
                    onClick={() => onPo(po.id)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors hover:bg-muted/50 active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-semibold text-sm tabular-nums">
                        From {po.reference}
                      </span>
                      <span className="truncate text-muted-foreground text-xs tabular-nums">
                        {poLine(po)}
                      </span>
                    </span>
                    <ChevronRightIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Button variant="outline" onClick={onFree} className="w-fit max-md:h-11">
            <ListPlusIcon aria-hidden />
            Add lines without a PO
          </Button>
        </section>
      )}
    </>
  )
}
