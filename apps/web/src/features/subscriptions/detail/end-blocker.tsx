import { Link } from '@tanstack/react-router'
import type { EndBlocker } from '@vento/shared'
import { CircleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

const link =
  'w-fit rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2'

/**
 * What's in the way, in place of the button (plan §6): the server's sentence ("₦6,000,000.00 is
 * held for AML review on this sale (RCT-0040). Clear it or reverse it before ending the sale.")
 * and where to decide it: **Open receipt** (for those who see receipts) or **Open Approvals**.
 */
export function EndBlockerNote({ blocker }: { blocker: EndBlocker }) {
  const seesReceipts = can(useEffectiveAccess().permissions, 'finance', 'view')
  const receipt = blocker.receiptId && seesReceipts ? blocker.receiptId : null
  return (
    <Alert variant="destructive" aria-live="polite">
      <CircleAlertIcon aria-hidden />
      <AlertDescription className="gap-1.5">
        <p>{blocker.message}</p>
        {receipt ? (
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: receipt }}
            className={link}
          >
            Open receipt
          </Link>
        ) : blocker.requestId ? (
          <Link to="/approvals" search={{ id: blocker.requestId }} className={link}>
            Open Approvals
          </Link>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

/** Someone who sees the sale but can't end it reads why there's no button. */
export const CANT_END =
  'Only people who can edit sales can end a sale. Ask your organization owner.'
