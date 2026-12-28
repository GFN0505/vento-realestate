import { useQuery } from '@tanstack/react-query'
import type { CompanyLock } from '@vento/shared'
import { Alert, AlertTitle } from '@vento/ui/ui/alert'
import { Clock3Icon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'
import { CLOSE_IDS } from './close-focus'
import { reopeningText } from './close-words'

/** The reopen's approval action, so Cancel request refreshes the books. */
export const PERIOD_REOPEN = 'finance.period.reopen'

/**
 * While a reopen waits (plan §7): "Reopening from October 2026 waiting for approval by Owner",
 * **See the request**, and **Cancel request** for whoever asked. Locking waits for it too.
 */
export function CloseWaiting({ c, onCancelled }: { c: CompanyLock; onCancelled: () => void }) {
  const waiting = c.reopenWaiting
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: waiting?.requestId ?? '' },
      staleTime: 30_000,
      retry: false,
    }),
    enabled: waiting !== null,
  }).data
  if (!waiting) return null
  const what = reopeningText(waiting.from)
  return (
    <div
      id={CLOSE_IDS.waiting}
      tabIndex={-1}
      className="rounded-[12px] outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      {request?.status === 'pending' && request.waitingFor ? (
        <WaitingForApproval
          pending={{
            requestId: request.id,
            waitingFor: request.waitingFor,
            requestedAt: request.createdAt,
            isOwn: request.isOwn,
          }}
          what={what}
          detail="nothing reopens until it's approved"
          canOpen={request.isOwn || request.canDecide}
          actionKey={PERIOD_REOPEN}
          onCancelled={onCancelled}
        />
      ) : (
        <Alert variant="warning" role="status">
          <Clock3Icon aria-hidden />
          <AlertTitle>{`${what} is waiting for approval. Asked by ${waiting.by}.`}</AlertTitle>
        </Alert>
      )}
    </div>
  )
}
