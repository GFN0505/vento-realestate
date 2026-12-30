import { type PaystackPayments, stuckPaymentsMessage } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { TriangleAlertIcon } from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { ageText, INTEGRATIONS_COPY } from './integrations-words'
import type { PaystackActions } from './use-paystack-actions'

type Props = { payments: PaystackPayments; entityId: string; actions: PaystackActions }

/**
 * *Payments* on a connected card (Finance slice 12 plan §7): "Last receipt 2 min ago" or "No
 * payments yet"; in rose, "2 payments couldn't be checked with Paystack" with **Try again** for
 * Finance create (they're checked again at once, then by the sweep).
 */
export function PaymentsFact({ payments, entityId, actions }: Props) {
  const retries = can(useEffectiveAccess().permissions, 'finance', 'create')
  const busy = actions.pending?.kind === 'retry-events' && actions.pending.key === entityId
  return (
    <div className="flex items-baseline justify-between gap-4 border-t py-2 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">Payments</dt>
      <dd className="flex min-w-0 flex-col items-end gap-1.5 text-right font-semibold">
        <span>
          {payments.lastReceiptAt
            ? `Last receipt ${ageText(payments.lastReceiptAt)}`
            : 'No payments yet'}
        </span>
        {payments.stuck > 0 && (
          <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-status-rose-fg">
            <span className="flex min-w-0 items-start gap-1.5">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
              {stuckPaymentsMessage(payments.stuck)}
            </span>
            {retries && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => void actions.retryEvents(entityId)}
                className="max-md:h-11"
              >
                {INTEGRATIONS_COPY.tryAgain}
              </Button>
            )}
          </span>
        )}
      </dd>
    </div>
  )
}
