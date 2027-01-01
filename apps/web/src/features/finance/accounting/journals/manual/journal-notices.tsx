import { useQuery } from '@tanstack/react-query'
import { DRAFT_STALE_MESSAGE, type JournalDraft, STATEMENT_MESSAGES } from '@vento/shared'
import { Alert, AlertDescription, AlertTitle } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LinkIcon, LoaderCircleIcon, RefreshCwIcon, Undo2Icon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'
import { JOURNAL_ACTION } from './journal-queries'
import type { ClearsTarget } from './journal-values'
import { cameBackText, JOURNAL_COPY, sentByText } from './journal-words'

/** The account list couldn't be read: the pickers can't offer anything until it is. */
export function AccountsError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span>{JOURNAL_COPY.accountsError}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          disabled={retrying}
          aria-busy={retrying || undefined}
          className="max-md:h-11"
        >
          {retrying && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {JOURNAL_COPY.tryAgain}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/**
 * A clearing journal (Finance slice 14, decision 0095) says what it clears: "Clears Paystack ·
 * ₦150,000.00 · 2 Jan 2027". Once that money is matched or cleared some other way, it says to
 * discard this one.
 */
export function ClearsNotice({
  draft,
  clears,
}: {
  draft: JournalDraft | null
  clears: ClearsTarget | undefined
}) {
  const label = draft?.clears?.label ?? clears?.label ?? null
  if (!label) return null
  if (draft?.clears && !draft.clears.open) {
    return (
      <Alert variant="warning" role="alert">
        <AlertDescription>{STATEMENT_MESSAGES.clears_not_open}</AlertDescription>
      </Alert>
    )
  }
  return (
    <p className="flex items-center gap-2 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px] tabular-nums">
      <LinkIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 [overflow-wrap:anywhere]">Clears {label}</span>
    </p>
  )
}

/** Someone else saved the draft meanwhile: what's typed stays until **Reload**. */
export function StaleNotice({ reloading, onReload }: { reloading: boolean; onReload: () => void }) {
  return (
    <Alert variant="warning" role="alert">
      <RefreshCwIcon aria-hidden />
      <AlertDescription className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span>{DRAFT_STALE_MESSAGE}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReload}
          disabled={reloading}
          aria-busy={reloading || undefined}
          className="max-md:h-11"
        >
          {reloading && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {JOURNAL_COPY.reload}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** Back with the maker (plan §7 "came back"): the approver's note, an expiry, or execute's words. */
export function CameBack({ cameBack }: { cameBack: NonNullable<JournalDraft['cameBack']> }) {
  const words = cameBackText(cameBack)
  if (cameBack.kind === 'cancelled') {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {words.title}
      </p>
    )
  }
  return (
    <Alert variant="warning" role="status">
      <Undo2Icon aria-hidden />
      <AlertTitle className="[overflow-wrap:anywhere]">{words.title}</AlertTitle>
      {words.detail && <AlertDescription>{words.detail}</AlertDescription>}
    </Alert>
  )
}

/**
 * The request's own status while the journal waits (who it waits for, **Cancel request** for the
 * sender). Someone who can't open the request sees who sent it and when.
 */
export function JournalWaiting({
  draft,
  onCancelled,
}: {
  draft: JournalDraft
  onCancelled: () => void
}) {
  const requestId = draft.waiting?.requestId
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: requestId ?? '' },
      staleTime: 30_000,
      retry: false,
    }),
    enabled: Boolean(requestId),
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
        actionKey={JOURNAL_ACTION}
        onCancelled={onCancelled}
      />
    )
  }
  return (
    <Alert variant="warning" role="status">
      <Clock3Icon aria-hidden />
      <AlertTitle>{JOURNAL_COPY.waitingTitle}</AlertTitle>
      {draft.sentBy && draft.sentAt && (
        <AlertDescription>{`${sentByText(draft.sentBy, draft.sentAt)} · nothing posts until it's approved.`}</AlertDescription>
      )}
    </Alert>
  )
}
