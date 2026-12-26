import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  dueDateText,
  lateOpeningsWarning,
  type OpeningRound,
  rateNotAtStartWarning,
} from '@vento/shared'
import { Alert, AlertDescription, AlertTitle } from '@vento/ui/ui/alert'
import { CircleCheckIcon, Clock3Icon, TriangleAlertIcon, Undo2Icon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'
import { OPENING_COPY, sentLine } from '../opening-words'
import { PostedEntry } from '../posted-entry'

export const OPENINGS_ACTION = 'finance.opening_balances.post'

/**
 * What the round's state asks of the reader (plan §8): waiting for approval (with **Cancel
 * request** for the sender), came back with the request's note, posted with its entry, and the
 * warnings send would raise (late register imports, rates not dated the start).
 */
export function OpeningNotices({ r }: { r: OpeningRound }) {
  const start = r.startOn ? dueDateText(r.startOn) : null
  const late =
    start &&
    lateOpeningsWarning(
      r.lateOpenings.map((l) => ({
        fileName: l.fileName,
        projectName: l.projectName,
        asAtText: dueDateText(l.asAt),
      })),
      start,
    )
  const rates =
    start &&
    rateNotAtStartWarning(
      r.ratesNotAtStart.map((x) => ({ code: x.code, rateDateText: dueDateText(x.rateDate) })),
      start,
    )
  return (
    <>
      {r.status === 'draft' && !r.startOn && (
        <Alert variant="warning" role="status">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription id="opening-no-start">
            No start date is saved yet.{' '}
            <Link
              to="/finance/accounting/books"
              search={{ entity: r.entityId }}
              className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              Pick it in Books settings
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {r.status === 'sent' && r.sent && <Waiting r={r} sent={r.sent} />}
      {r.status === 'draft' && r.cameBack?.cancelled && (
        <p role="status" className="text-muted-foreground text-sm">
          {r.cameBack.note}
        </p>
      )}
      {r.status === 'draft' && r.cameBack && !r.cameBack.cancelled && (
        <Alert variant="warning" role="status">
          <Undo2Icon aria-hidden />
          <AlertTitle>{r.cameBack.note}</AlertTitle>
          <AlertDescription>{OPENING_COPY.changeAndSend}</AlertDescription>
        </Alert>
      )}
      {r.status === 'posted' && r.posted && (
        <Alert variant="success" role="status">
          <CircleCheckIcon aria-hidden />
          <AlertDescription className="block">
            <PostedEntry posted={r.posted} />
          </AlertDescription>
        </Alert>
      )}
      {r.status !== 'posted' &&
        [late, rates].filter(Boolean).map((text) => (
          <Alert key={text as string} variant="warning" role="status">
            <TriangleAlertIcon aria-hidden />
            <AlertDescription>{text}</AlertDescription>
          </Alert>
        ))}
    </>
  )
}

/**
 * The request's own status, read from the inbox's record (who it waits for, whether it's mine).
 * Someone who can't open the request sees who sent it and when.
 */
function Waiting({ r, sent }: { r: OpeningRound; sent: NonNullable<OpeningRound['sent']> }) {
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: sent.requestId ?? '' },
      staleTime: 30_000,
      retry: false,
    }),
    enabled: Boolean(sent.requestId),
  }).data
  if (request?.status === 'pending' && request.waitingFor) {
    return (
      <WaitingForApproval
        pending={{
          requestId: request.id,
          waitingFor: request.waitingFor,
          requestedAt: request.createdAt,
          isOwn: request.isOwn,
        }}
        canOpen={request.isOwn || request.canDecide}
        detail="nothing posts until it's approved"
        actionKey={OPENINGS_ACTION}
      />
    )
  }
  return (
    <Alert variant="warning" role="status">
      <Clock3Icon aria-hidden />
      <AlertTitle>Waiting for approval</AlertTitle>
      <AlertDescription>
        {sentLine(sent)}
        {r.round === 1 ? ' · nothing dated on or before the start can be recorded meanwhile.' : '.'}
      </AlertDescription>
    </Alert>
  )
}
