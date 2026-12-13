import { Link } from '@tanstack/react-router'
import { HOLD_REASON_LABELS, moneyText, type RecordReceiptOutput } from '@vento/shared'
import { ShieldAlertIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { firstName } from '../receipts/receipt-words'

/**
 * Recorded and held for AML review (spec *Receipt*: cash at the limit, same-day cash adding up to
 * it, or a rate far from the sale's): why, that it already counts on the balance, and that the
 * receipt goes out once someone else with Compliance edit clears it.
 */
export function HeldDone({
  out,
  outcome,
  onClose,
}: {
  out: RecordReceiptOutput
  /** "SUB-0142 is now active.", "Credit ₦… kept." from the server's answer. */
  outcome: string[]
  onClose: () => void
}) {
  const r = out.receipt
  const reason = r.held ? HOLD_REASON_LABELS[r.held.reason] : null
  return (
    <div className="flex flex-col gap-5">
      <div
        role="status"
        className="flex items-start gap-3 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-4 py-3.5"
      >
        <ShieldAlertIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-status-amber-fg" />
        <div className="flex flex-col gap-1 text-[13px] leading-relaxed">
          <p className="font-semibold text-status-amber-fg">
            {moneyText(r.amount, r.currency)} recorded{reason ? ` · ${reason}` : ''}
          </p>
          <p>
            It counts on what {firstName(r.buyerName)} has paid now. No receipt goes to the buyer
            until someone else with Compliance access clears it.
          </p>
          {outcome.map((line) => (
            <p key={line} className="font-medium">
              {line}
            </p>
          ))}
        </div>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} className="max-md:h-12">
          Done
        </Button>
        <Button asChild className="max-md:h-12">
          <Link to="/finance/receipts/{-$receiptId}" params={{ receiptId: r.id }}>
            Open {r.number}
          </Link>
        </Button>
      </div>
    </div>
  )
}
