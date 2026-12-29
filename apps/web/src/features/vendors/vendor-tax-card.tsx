import { useQuery } from '@tanstack/react-query'
import {
  NO_TAX_ID_WHT_TEXT,
  residencyText,
  taxIdMaskText,
  type VendorTaxDetails,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { PencilIcon } from 'lucide-react'
import { vendorTaxQuery } from '@/features/finance/bills/bills-queries'
import { preloadVendorTaxSheet } from './vendor-sheets-lazy'

/** "NIN ••••3921"; amber "No TIN" / "No tax ID" when there's none. Never the number (0081). */
export function taxIdWords(v: Pick<VendorTaxDetails, 'kind' | 'taxId'>): {
  text: string
  missing: boolean
} {
  if (v.taxId) return { text: taxIdMaskText(v.taxId.form, v.taxId.last4), missing: false }
  return { text: v.kind === 'company' ? 'No TIN' : 'No tax ID', missing: true }
}

/**
 * Tax details on the vendor page (plan §7; the vendor page's card pattern, no board): what
 * withholding tax reads, for Finance. A person's tax ID shows as its form and last 4 only.
 * **Edit tax details** opens the sheet (`?sheet=tax`) for those with Finance edit.
 */
export function VendorTaxCard({
  vendorId,
  onEdit,
}: {
  vendorId: string
  onEdit: (() => void) | null
}) {
  const query = useQuery(vendorTaxQuery(vendorId))
  const v = query.data
  const tax = v ? taxIdWords(v) : null
  return (
    <section aria-labelledby="tax-title" className="flex flex-col rounded-[10px] border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <h2 id="tax-title" className="font-heading font-semibold text-[15px]">
          Tax details
        </h2>
        {onEdit && v && (
          <Button
            variant="ghost"
            size="sm"
            data-vendor-tax-edit
            onClick={onEdit}
            onPointerEnter={preloadVendorTaxSheet}
            onFocus={preloadVendorTaxSheet}
            className="-mr-2 max-md:h-11"
          >
            <PencilIcon aria-hidden />
            Edit tax details
          </Button>
        )}
      </div>
      {query.isError && !v ? (
        <div className="flex flex-col items-start gap-2 px-4 py-3 text-[13px] text-muted-foreground sm:px-5">
          Tax details couldn't load.
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !v || !tax ? (
        <div aria-hidden className="flex flex-col gap-2 px-4 py-3 sm:px-5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : (
        <dl className="flex flex-col divide-y px-4 sm:px-5">
          <Row label="Tax ID">
            <span className={tax.missing ? 'font-semibold text-status-amber-fg' : 'tabular-nums'}>
              {tax.text}
            </span>
            {tax.missing && (
              <span className="block text-muted-foreground text-xs">{NO_TAX_ID_WHT_TEXT}</span>
            )}
          </Row>
          <Row label="Residency">{residencyText(v.kind, v.resident, v.state)}</Row>
          <Row label="Small business">
            {v.smallBusiness
              ? `Yes${v.smallBusinessRule ? ` · ${v.smallBusinessRule}` : ''}`
              : 'No'}
          </Row>
          <Row label="VAT">{v.vatRegistered ? 'Registered' : 'Not registered'}</Row>
        </dl>
      )}
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}
