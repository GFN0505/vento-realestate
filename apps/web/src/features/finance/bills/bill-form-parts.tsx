import type { Unbilled, VendorTaxSummary } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { VendorTaxLine } from './bill-start'

const section = 'flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5'
const note =
  'rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px]'

/** Who the bill is from and where its lines come from, with **Change** on New bill. */
export function BillFrom({
  id,
  vendor,
  goods,
  onChange,
}: {
  id: string
  vendor: VendorTaxSummary
  goods: Unbilled | null
  onChange: (() => void) | null
}) {
  return (
    <section aria-labelledby={`${id}-vendor`} className={section}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`${id}-vendor`} className="font-heading font-semibold text-[15px]">
            {vendor.name}
          </h2>
          <VendorTaxLine vendor={vendor} />
          <span className="text-[13px] tabular-nums">
            {goods
              ? `From ${goods.purchaseOrder.reference} · ${goods.purchaseOrder.project.name}`
              : 'Lines without a purchase order'}
          </span>
        </div>
        {onChange && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onChange}
            className="max-md:h-11"
          >
            Change
          </Button>
        )}
      </div>
    </section>
  )
}

/** No VAT rate on the bill date: the save would be refused, so it says so up front. */
export function VatMissingAlert({ text }: { text: string }) {
  return (
    <p role="alert" className={note}>
      {text}
    </p>
  )
}

/** Someone saved the draft first: their changes load, then the person makes theirs again. */
export function StaleDraftAlert({ onReload }: { onReload?: () => void }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-between gap-3 ${note}`}>
      <span>
        Someone saved this draft after you opened it. Load their changes, then make yours again.
      </span>
      {onReload && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReload}
          className="max-md:h-11"
        >
          Load their changes
        </Button>
      )}
    </div>
  )
}
