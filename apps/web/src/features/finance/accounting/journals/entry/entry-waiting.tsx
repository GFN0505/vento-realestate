import { useQuery } from '@tanstack/react-query'
import type { EntryDetail } from '@vento/shared'
import { Alert, AlertTitle } from '@vento/ui/ui/alert'
import { Clock3Icon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'
import { JOURNAL_ACTION } from '../manual/journal-queries'
import { REVERSE_COPY } from './reverse-words'

/** The waiting banner's id: focus lands here once a reversal is sent. */
export const ENTRY_WAITING_ID = 'entry-reversal-waiting'

/**
 * While a reversal waits (plan §7): "Reversal waiting for approval by Aisha Bello", **See the
 * request**, and **Cancel request** for whoever asked. Someone who can't open the request sees
 * that it waits. Nothing has posted yet.
 */
export function EntryWaiting({
  e,
  focus,
  onCancelled,
}: {
  e: EntryDetail
  /** Just sent: the banner takes focus as it appears, so the reader hears it. */
  focus: boolean
  onCancelled: () => void
}) {
  const requestId = e.reversal?.waitingRequestId ?? null
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus && requestId) box.current?.focus()
  }, [focus, requestId])
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: requestId ?? '' },
      staleTime: 30_000,
      retry: false,
    }),
    enabled: requestId !== null,
  }).data
  if (!requestId) return null
  return (
    <div
      ref={box}
      id={ENTRY_WAITING_ID}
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
          what={REVERSE_COPY.waiting}
          canOpen={request.isOwn || request.canDecide}
          detail={REVERSE_COPY.waitingDetail}
          actionKey={JOURNAL_ACTION}
          onCancelled={onCancelled}
        />
      ) : (
        <Alert variant="warning" role="status">
          <Clock3Icon aria-hidden />
          <AlertTitle>{REVERSE_COPY.waitingFallback}</AlertTitle>
        </Alert>
      )}
    </div>
  )
}
