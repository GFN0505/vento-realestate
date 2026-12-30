import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { fromBankText, PAY_COPY, payButtonText } from './pay-words'

type Props = {
  /** What the bank pays, once the server has worked it out for what's typed now. */
  bank: string | null
  canPay: boolean
  pending: boolean
  working: boolean
  online: boolean
  stale: boolean
  error: unknown
  onCancel: () => void
}

/**
 * Record payment's footer: the refusal or the stale words, what leaves the bank (desktop), Cancel
 * and **Pay ₦X**. Pay is `aria-disabled` rather than disabled while it can't go, so focus stays
 * on it; the WHT block is the sheet's one live region, so nothing here announces itself.
 */
export function PayBillFooter({
  bank,
  canPay,
  pending,
  working,
  online,
  stale,
  error,
  onCancel,
}: Props) {
  return (
    <SheetFooter>
      <SaveErrorAlert error={stale ? null : error} />
      {stale && <p className="text-[13px] text-muted-foreground">{PAY_COPY.stale}</p>}
      {!online && <p className="text-[13px] text-muted-foreground">{PAY_COPY.offline}</p>}
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-[13px] text-muted-foreground tabular-nums max-sm:hidden">
          {bank !== null ? fromBankText(bank) : working ? PAY_COPY.working : ''}
        </p>
        <div className="flex flex-1 items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={pending}
            className="shrink-0 max-md:h-12"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            data-pay-submit
            aria-disabled={!canPay || undefined}
            aria-busy={pending || working || undefined}
            title={online ? undefined : PAY_COPY.offline}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-auto max-md:min-h-12 max-md:min-w-0 max-md:flex-1 max-md:whitespace-normal max-md:py-2"
          >
            {(pending || working) && (
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
            )}
            {payButtonText(bank)}
          </Button>
        </div>
      </div>
    </SheetFooter>
  )
}
