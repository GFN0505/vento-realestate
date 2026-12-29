import { Link } from '@tanstack/react-router'
import {
  type Bill,
  NO_TAX_ID_WHT_TEXT,
  residencyText,
  taxIdMaskText,
  type VendorTaxSummary,
} from '@vento/shared'
import type { ReactNode } from 'react'

const link =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    // Centred, so a 44px link on phones (Name) lines up with its label.
    <div className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right tabular-nums">{children}</dd>
    </div>
  )
}

/** "TIN ••••0001"; a person's "NIN ••••3921"; amber "No TIN" (WHT doubles without one). */
export function taxIdLine(v: Pick<VendorTaxSummary, 'kind' | 'taxId'>): {
  text: string
  missing: boolean
} {
  if (!v.taxId) return { text: v.kind === 'company' ? 'No TIN' : 'No tax ID', missing: true }
  return { text: taxIdMaskText(v.taxId.form, v.taxId.last4), missing: false }
}

/**
 * Vendor (board VendorBill): the tax facts the bill and its WHT read. A TIN is "on file", never
 * "verified" (Vento Real Estate can't check one with the NRS); a person's tax ID shows its last 4
 * only. **Edit tax details** for Finance edit, on the vendor's page.
 */
export function BillVendor({ bill, canEdit }: { bill: Bill; canEdit: boolean }) {
  const v = bill.vendorTax
  const tax = taxIdLine(v)
  return (
    <section aria-labelledby="bill-vendor" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="bill-vendor"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Vendor
      </h2>
      <dl className="flex flex-col divide-y px-4 sm:px-5">
        <Row label="Name">
          <Link
            to="/vendors/{-$vendorId}"
            params={{ vendorId: v.id }}
            preload="intent"
            className={link}
          >
            {v.name}
          </Link>
        </Row>
        <Row label="Tax ID">
          <span className={tax.missing ? 'font-semibold text-status-amber-fg' : undefined}>
            {tax.text}
          </span>
          {/* A company's TIN is "on file", never "verified": Vento can't check one with the NRS. */}
          {!tax.missing && v.kind === 'company' && ' · on file'}
          {tax.missing && (
            <span className="block text-muted-foreground text-xs">{NO_TAX_ID_WHT_TEXT}</span>
          )}
        </Row>
        <Row label="VAT">{v.vatRegistered ? 'Registered' : 'Not registered'}</Row>
        <Row label="Residency">{residencyText(v.kind, v.resident, v.state)}</Row>
        {v.smallBusiness && v.kind === 'company' && <Row label="Declared a small company">Yes</Row>}
      </dl>
      {canEdit && (
        <div className="border-t px-4 py-2 sm:px-5">
          <Link
            to="/vendors/{-$vendorId}"
            params={{ vendorId: v.id }}
            search={{ sheet: 'tax' }}
            preload="intent"
            className={`${link} text-[13px]`}
          >
            Edit tax details
          </Link>
        </div>
      )}
    </section>
  )
}
