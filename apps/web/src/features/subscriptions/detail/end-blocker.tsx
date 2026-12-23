import { Link } from '@tanstack/react-router'
import type { EndBlocker, RescheduleBlocker } from '@vento/shared'
import { CircleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { BLOCKER_NEXT_STEP } from './ending-words'

const link =
  'w-fit rounded-sm max-md:inline-flex max-md:min-h-11 max-md:items-center font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2'

/** A sentence saying why the sale can't end from here, with where to act when there's a way. */
export function EndNote({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <Alert variant="destructive" aria-live="polite">
      <CircleAlertIcon aria-hidden />
      <AlertDescription className="gap-1.5">
        <p>{message}</p>
        {children}
      </AlertDescription>
    </Alert>
  )
}

/** Any sheet's blocker (an ending's or a reschedule's): the server's sentence and what to open. */
export type SheetBlocker = Pick<
  EndBlocker | RescheduleBlocker,
  'reason' | 'message' | 'receiptId' | 'requestId'
>

/**
 * What's in the way, at the top of the end or reschedule sheet (plans §6): the server's sentence
 * ("₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before
 * ending the sale.") and where to decide it: **Open receipt** (for those who see receipts) or
 * **Open Approvals** (for those who can decide it: a waiting ending, reversal or reschedule goes
 * to Finance, then Owner, by default; or for whoever asked, `ownRequest`, on their own tab).
 */
export function BlockerNote({
  blocker,
  ownRequest = false,
}: {
  blocker: SheetBlocker
  ownRequest?: boolean
}) {
  const perms = useEffectiveAccess().permissions
  const receipt = blocker.receiptId && can(perms, 'finance', 'view') ? blocker.receiptId : null
  const canDecide = can(perms, 'finance', 'approve') || can(perms, 'sales', 'approve')
  const request = blocker.requestId && (canDecide || ownRequest) ? blocker.requestId : null
  return (
    <EndNote message={blocker.message}>
      {receipt ? (
        <Link to="/finance/receipts/{-$receiptId}" params={{ receiptId: receipt }} className={link}>
          Open receipt
        </Link>
      ) : request ? (
        <Link
          to="/approvals"
          search={{ tab: ownRequest && !canDecide ? 'mine' : undefined, id: request }}
          className={link}
        >
          Open Approvals
        </Link>
      ) : BLOCKER_NEXT_STEP[blocker.reason] ? (
        <p>{BLOCKER_NEXT_STEP[blocker.reason]}</p>
      ) : null}
    </EndNote>
  )
}

/** Someone who sees the sale but can't end it reads why there's no button. */
export const CANT_END =
  'Only people who can edit sales can end a sale. Ask your organization owner.'
